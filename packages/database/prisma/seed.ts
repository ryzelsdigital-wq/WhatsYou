import bcrypt from 'bcryptjs';
import { PrismaClient, UserRole, UserStatus } from '@prisma/client';

const prisma = new PrismaClient();

const DEFAULT_PLANS = [
  {
    name: 'Starter',
    slug: 'starter',
    description: 'For solo shops and small local businesses getting started on WhatsApp.',
    priceMonthlyCents: 2900,
    currency: 'USD',
    monthlyReplies: 1000,
    maxDocuments: 15,
    maxNumbers: 1,
    maxDocumentSizeMb: 10,
    maxKnowledgeChunks: 1500,
    maxTeamMembers: 2,
    maxLeads: 1000,
    dailySendCapPerNumber: 250,
    allowByok: true,
    allowGoogleSheets: true,
    isActive: true,
  },
  {
    name: 'Business',
    slug: 'business',
    description: 'For growing SMB sales and support teams with higher chat volume.',
    priceMonthlyCents: 7900,
    currency: 'USD',
    monthlyReplies: 5000,
    maxDocuments: 50,
    maxNumbers: 2,
    maxDocumentSizeMb: 20,
    maxKnowledgeChunks: 6000,
    maxTeamMembers: 6,
    maxLeads: 10000,
    dailySendCapPerNumber: 500,
    allowByok: true,
    allowGoogleSheets: true,
    isActive: true,
  },
  {
    name: 'Pro',
    slug: 'pro',
    description: 'High-volume plan with generous knowledge limits and team capacity.',
    priceMonthlyCents: 19900,
    currency: 'USD',
    monthlyReplies: 20000,
    maxDocuments: 200,
    maxNumbers: 5,
    maxDocumentSizeMb: 50,
    maxKnowledgeChunks: 25000,
    maxTeamMembers: 20,
    maxLeads: 50000,
    dailySendCapPerNumber: 1000,
    allowByok: true,
    allowGoogleSheets: true,
    isActive: true,
  },
] as const;

async function main(): Promise<void> {
  for (const plan of DEFAULT_PLANS) {
    await prisma.plan.upsert({
      where: { slug: plan.slug },
      update: {
        name: plan.name,
        description: plan.description,
        priceMonthlyCents: plan.priceMonthlyCents,
        monthlyReplies: plan.monthlyReplies,
        maxDocuments: plan.maxDocuments,
        maxNumbers: plan.maxNumbers,
        maxDocumentSizeMb: plan.maxDocumentSizeMb,
        maxKnowledgeChunks: plan.maxKnowledgeChunks,
        maxTeamMembers: plan.maxTeamMembers,
        maxLeads: plan.maxLeads,
        dailySendCapPerNumber: plan.dailySendCapPerNumber,
        allowByok: plan.allowByok,
        allowGoogleSheets: plan.allowGoogleSheets,
        isActive: plan.isActive,
      },
      create: { ...plan },
    });
  }

  const email = (process.env.SEED_SUPER_ADMIN_EMAIL ?? 'admin@replymate.local').trim().toLowerCase();
  const password = process.env.SEED_SUPER_ADMIN_PASSWORD ?? 'ChangeMe123!Strong';
  const name = process.env.SEED_SUPER_ADMIN_NAME ?? 'Platform Super Admin';

  if (password.length < 10) {
    throw new Error('SEED_SUPER_ADMIN_PASSWORD must be at least 10 characters long.');
  }

  const passwordHash = await bcrypt.hash(password, 12);

  await prisma.user.upsert({
    where: { email },
    update: {
      name,
      role: UserRole.SUPER_ADMIN,
      status: UserStatus.ACTIVE,
      tenantId: null,
      emailVerifiedAt: new Date(),
    },
    create: {
      email,
      name,
      passwordHash,
      role: UserRole.SUPER_ADMIN,
      status: UserStatus.ACTIVE,
      tenantId: null,
      emailVerifiedAt: new Date(),
    },
  });

  // The env-configured account is the only platform Super Admin: remove any
  // previous one (e.g. after SEED_SUPER_ADMIN_EMAIL is changed).
  const removed = await prisma.user.deleteMany({
    where: { role: UserRole.SUPER_ADMIN, tenantId: null, email: { not: email } },
  });
  if (removed.count > 0) {
    console.info(`Removed ${removed.count} previous Super Admin account(s).`);
  }

  console.info(`Seeded ${DEFAULT_PLANS.length} plans and Super Admin (${email}).`);
}

main()
  .catch((error) => {
    console.error('Database seed failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
