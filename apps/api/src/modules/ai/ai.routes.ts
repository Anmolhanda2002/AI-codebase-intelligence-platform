import { Router } from 'express';
import { z } from 'zod';
import { aiLimiter } from '../../middleware/rateLimit';
import { requireRepoAccess, userOrganizationIds } from '../../middleware/rbac';
import { validate } from '../../middleware/validate';
import { Conversation, Message, RepositoryBranch, oid } from '../../models';
import { aiEngine } from '../../services/aiEngine';
import { assertQuota, audit, recordUsage } from '../../services/usage';
import { badRequest, notFound } from '../../utils/errors';
import { asyncHandler, ok, pageQuery, paginated } from '../../utils/http';
import { parseSse } from '../../utils/sse';
import { logger } from '../../config/logger';

const router = Router();

const chatSchema = z.object({
  repositoryId: z.string(),
  branch: z.string().min(1).max(255).optional(),
  conversationId: z.string().optional(),
  message: z.string().trim().min(1).max(8000),
  filePaths: z.array(z.string().max(1000)).max(20).optional(),
});

/**
 * Streams an answer as Server-Sent Events:
 *   event: conversation {conversationId}
 *   event: meta {intent, citations}       (retrieved evidence)
 *   event: token {text}
 *   event: done {citations, usage, mode, unverifiedCitations, messageId}
 *   event: error {code, message}
 */
router.post('/chat', aiLimiter, validate({ body: chatSchema }), requireRepoAccess('viewer', 'body', 'repositoryId'), asyncHandler(async (req, res) => {
  const body = req.validated!.body as z.infer<typeof chatSchema>;
  const repo = req.repository!;
  const branch = body.branch ?? repo.defaultBranch;
  const branchDoc = await RepositoryBranch.findOne({ repositoryId: repo._id, name: branch }).lean();
  if (!branchDoc?.lastIndexedSha) throw badRequest(`Branch "${branch}" has not been indexed yet`);
  await assertQuota(req.auth!.userId);

  let conversation = body.conversationId
    ? await Conversation.findOne({ _id: body.conversationId, userId: req.auth!.userId, repositoryId: repo._id, deletedAt: null })
    : null;
  if (body.conversationId && !conversation) throw notFound('Conversation');
  if (!conversation) {
    conversation = await Conversation.create({
      repositoryId: repo._id, organizationId: repo.organizationId, userId: req.auth!.userId, branch, title: body.message.slice(0, 80),
    });
  }
  const history = (await Message.find({ conversationId: conversation._id }).sort({ createdAt: -1 }).limit(10).lean())
    .reverse().map((m) => ({ role: m.role, content: m.content }));
  await Message.create({ conversationId: conversation._id, role: 'user', content: body.message });

  res.status(200).set({ 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
  res.flushHeaders();
  const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  send('conversation', { conversationId: conversation._id });

  const controller = new AbortController();
  res.on('close', () => controller.abort());
  let answer = '';
  let done: any = null;
  let errorMsg: string | undefined;
  try {
    const upstream = await aiEngine.stream('/v1/chat', {
      repositoryId: String(repo._id), branch, question: body.message, history, filePaths: body.filePaths,
    }, controller.signal, String(req.id));
    for await (const ev of parseSse(upstream.body!)) {
      if (ev.event === 'token') answer += ev.data.text;
      if (ev.event === 'done') {
        done = ev.data;
        continue;
      }
      if (ev.event === 'error') errorMsg = ev.data.message;
      send(ev.event, ev.data);
    }
  } catch (err) {
    if (!controller.signal.aborted) {
      logger.error({ err }, 'chat stream failed');
      errorMsg = 'The AI engine is unavailable. Please try again shortly.';
      send('error', { code: 'AI_ENGINE_UNAVAILABLE', message: errorMsg });
    }
  }
  const saved = await Message.create({
    conversationId: conversation._id, role: 'assistant', content: answer || (errorMsg ? `⚠️ ${errorMsg}` : '(no answer)'),
    citations: done?.citations ?? [], unverifiedCitations: done?.unverifiedCitations ?? [], intent: done?.intent, mode: done?.mode ?? null,
    usage: done?.usage ?? null, error: errorMsg,
  });
  await Conversation.updateOne({ _id: conversation._id }, { $inc: { messageCount: 2 }, lastMessageAt: new Date() });
  await recordUsage({ userId: req.auth!.userId, organizationId: repo.organizationId, repositoryId: repo._id, action: 'chat', usage: done?.usage });
  if (!res.writableEnded) {
    if (done) send('done', { ...done, messageId: saved._id, conversationId: conversation._id });
    res.end();
  }
}));

router.get('/conversations', validate({ query: pageQuery.extend({ repositoryId: z.string().optional() }) }), asyncHandler(async (req, res) => {
  const { page, pageSize, repositoryId } = req.validated!.query;
  const orgs = await userOrganizationIds(req.auth!.userId);
  const filter: Record<string, unknown> = { userId: oid(req.auth!.userId), deletedAt: null, organizationId: { $in: orgs } };
  if (repositoryId) filter.repositoryId = oid(repositoryId);
  const [items, total] = await Promise.all([
    Conversation.find(filter).sort({ lastMessageAt: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean(),
    Conversation.countDocuments(filter),
  ]);
  paginated(res, items, page, pageSize, total);
}));

async function ownConversation(userId: string, id: string) {
  const c = await Conversation.findOne({ _id: id, userId, deletedAt: null }).lean();
  if (!c) throw notFound('Conversation');
  return c;
}

router.get('/conversations/:id', asyncHandler(async (req, res) => {
  const c = await ownConversation(req.auth!.userId, req.params.id);
  const messages = await Message.find({ conversationId: c._id }).sort({ createdAt: 1 }).lean();
  ok(res, { conversation: c, messages });
}));

router.get('/conversations/:id/export', asyncHandler(async (req, res) => {
  const c = await ownConversation(req.auth!.userId, req.params.id);
  const messages = await Message.find({ conversationId: c._id }).sort({ createdAt: 1 }).lean();
  const md = [`# ${c.title}`, `_Branch: ${c.branch} · Exported ${new Date().toISOString()}_`, ''];
  for (const m of messages) {
    md.push(`## ${m.role === 'user' ? 'Question' : 'CodeMind AI'}`, '', m.content, '');
    if (m.citations?.length) {
      md.push('**Sources**', ...m.citations.map((ci: any) => `- [${ci.id}] \`${ci.filePath}:${ci.startLine}-${ci.endLine}\``), '');
    }
  }
  res.setHeader('content-type', 'text/markdown; charset=utf-8');
  res.setHeader('content-disposition', `attachment; filename="conversation-${c._id}.md"`);
  res.send(md.join('\n'));
}));

router.delete('/conversations/:id', asyncHandler(async (req, res) => {
  const c = await ownConversation(req.auth!.userId, req.params.id);
  await Conversation.updateOne({ _id: c._id }, { deletedAt: new Date() });
  await audit(req, 'conversation.deleted', { organizationId: c.organizationId, resourceType: 'conversation', resourceId: c._id });
  ok(res, { deleted: true });
}));

export default router;
