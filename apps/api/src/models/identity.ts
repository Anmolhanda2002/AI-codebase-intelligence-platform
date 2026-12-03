import { Schema, model, type InferSchemaType, type HydratedDocument, Types } from 'mongoose';
import { ROLES } from '@codemind/shared-types';

const userSchema = new Schema(
  {
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    passwordHash: { type: String, select: false },
    emailVerified: { type: Boolean, default: false },
    githubId: { type: String },
    avatarUrl: String,
    defaultOrganizationId: { type: Schema.Types.ObjectId, ref: 'Organization' },
    failedLogins: { type: Number, default: 0 },
    lockedUntil: Date,
    lastLoginAt: Date,
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
userSchema.index({ email: 1 }, { unique: true });
userSchema.index({ githubId: 1 }, { unique: true, sparse: true });
userSchema.set('toJSON', {
  transform: (_doc, ret: Record<string, unknown>) => {
    delete ret.passwordHash;
    delete ret.failedLogins;
    delete ret.lockedUntil;
    delete ret.__v;
    return ret;
  },
});
export const User = model('User', userSchema);
export type UserDoc = HydratedDocument<InferSchemaType<typeof userSchema>>;

const memberSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    role: { type: String, enum: ROLES, required: true },
    joinedAt: { type: Date, default: Date.now },
  },
  { _id: false },
);

const organizationSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    slug: { type: String, required: true, lowercase: true, maxlength: 140 },
    personal: { type: Boolean, default: false },
    members: { type: [memberSchema], default: [] },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
organizationSchema.index({ slug: 1 }, { unique: true });
organizationSchema.index({ 'members.userId': 1 });
export const Organization = model('Organization', organizationSchema);
export type OrganizationDoc = HydratedDocument<InferSchemaType<typeof organizationSchema>>;

const workspaceSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    name: { type: String, required: true, maxlength: 120 },
    description: { type: String, maxlength: 500 },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
workspaceSchema.index({ organizationId: 1, name: 1 }, { unique: true, partialFilterExpression: { deletedAt: null } });
export const Workspace = model('Workspace', workspaceSchema);

const sessionSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    refreshTokenHash: { type: String, required: true },
    userAgent: { type: String, maxlength: 400 },
    ip: String,
    expiresAt: { type: Date, required: true },
    lastUsedAt: { type: Date, default: Date.now },
    revokedAt: { type: Date, default: null },
    replacedBy: { type: Schema.Types.ObjectId, default: null },
  },
  { timestamps: true },
);
sessionSchema.index({ refreshTokenHash: 1 }, { unique: true });
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const Session = model('Session', sessionSchema);

const verificationTokenSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    type: { type: String, enum: ['verify_email', 'reset_password'], required: true },
    tokenHash: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
verificationTokenSchema.index({ tokenHash: 1 }, { unique: true });
verificationTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const VerificationToken = model('VerificationToken', verificationTokenSchema);

const githubInstallationSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    githubUserId: { type: String, required: true },
    login: { type: String, required: true },
    encryptedToken: { type: String, required: true, select: false },
    scopes: [String],
    revokedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
githubInstallationSchema.index({ userId: 1 }, { unique: true });
export const GitHubInstallation = model('GitHubInstallation', githubInstallationSchema);

export const oid = (id: string | Types.ObjectId) => new Types.ObjectId(String(id));
