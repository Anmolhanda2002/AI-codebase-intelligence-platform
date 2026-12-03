import type { NextFunction, Request, Response } from 'express';
import { isValidObjectId } from 'mongoose';
import { roleRank, type Role } from '@codemind/shared-types';
import { Organization, Repository, oid } from '../models';
import { badRequest, forbidden, notFound } from '../utils/errors';

export async function membershipFor(userId: string, organizationId: string) {
  if (!isValidObjectId(organizationId)) return null;
  const org = await Organization.findOne({ _id: organizationId, deletedAt: null, 'members.userId': oid(userId) }, { members: 1 }).lean();
  const m = org?.members.find((x) => String(x.userId) === userId);
  return m ? { organizationId: org!._id, role: m.role as Role } : null;
}

export async function userOrganizationIds(userId: string) {
  const orgs = await Organization.find({ deletedAt: null, 'members.userId': oid(userId) }, { _id: 1 }).lean();
  return orgs.map((o) => o._id);
}

/**
 * Loads the repository identified by req.params.id / body.repositoryId / query.repositoryId and
 * verifies the caller is a member of its organization with at least `minRole`.
 * Returns 404 (not 403) for repositories in organizations the user cannot see, to avoid leaking existence.
 */
export function requireRepoAccess(minRole: Role = 'viewer', source: 'params' | 'body' | 'query' = 'params', key = 'id') {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const container = (source === 'params' ? req.params : source === 'body' ? req.body : req.query) as Record<string, unknown>;
      const id = String(container?.[key] ?? '');
      if (!isValidObjectId(id)) throw badRequest(`${key} must be a valid id`);
      const repo = await Repository.findOne({ _id: id, deletedAt: null });
      if (!repo) throw notFound('Repository');
      const m = await membershipFor(req.auth!.userId, String(repo.organizationId));
      if (!m) throw notFound('Repository');
      if (roleRank(m.role) < roleRank(minRole)) throw forbidden(`Requires ${minRole} role or higher`);
      req.repository = repo;
      req.membership = m;
      next();
    } catch (e) {
      next(e);
    }
  };
}

export function requireOrgRole(minRole: Role, source: 'params' | 'body' | 'query' = 'params', key = 'orgId') {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const container = (source === 'params' ? req.params : source === 'body' ? req.body : req.query) as Record<string, unknown>;
      const m = await membershipFor(req.auth!.userId, String(container?.[key] ?? ''));
      if (!m) throw notFound('Organization');
      if (roleRank(m.role) < roleRank(minRole)) throw forbidden(`Requires ${minRole} role or higher`);
      req.membership = m;
      next();
    } catch (e) {
      next(e);
    }
  };
}

/** Throws unless the loaded membership meets minRole (for checks inside handlers). */
export function assertRole(req: Request, minRole: Role) {
  if (!req.membership || roleRank(req.membership.role) < roleRank(minRole)) throw forbidden(`Requires ${minRole} role or higher`);
}
