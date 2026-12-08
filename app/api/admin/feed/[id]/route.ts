import { NextRequest, NextResponse } from 'next/server';
import { revalidatePublicFeedSurfaces } from '@/lib/feed/revalidate-public';
import { z } from 'zod';
import { FeedPostType, FeedPostStatus } from '@prisma/client';
import { guardAdminMutation, guardAdminRead } from '@/lib/auth/guard-admin-api';
import { getAdminFeedPostById, updateAdminFeedPost } from '@/lib/services/feed';
import { isMissingFeedCoverImage } from '@/lib/feed/constants';
import { normalizeCoverImageUrl } from '@/lib/images/normalize-remote-image';
import { prisma, ensureDbConnection } from '@/lib/db/prisma';
import { zodErrorMessage } from '@/lib/api/zod-validation';
import { validateFeedMediaUrl } from '@/lib/feed/embed';

const mediaSchema = z.object({
  type: z.enum(['image', 'video', 'embed', 'reel']),
  url: z.string().url(),
  thumbnail: z.string().url().optional().nullable(),
  alt: z.string().max(200).optional().nullable(),
  caption: z.string().max(500).optional().nullable()
}).superRefine((m, ctx) => {
  // Gömme yalnızca izinli platform oynatıcısı; harici video dosyası hotlink edilmez
  const problem = validateFeedMediaUrl(m.type, m.url);
  if (problem) ctx.addIssue({ code: 'custom', message: problem, path: ['url'] });
});

const updateSchema = z.object({
  title: z.string().min(3).max(300).optional(),
  headline: z.string().max(300).optional().nullable(),
  summary: z.string().min(10).max(500).optional(),
  content: z.string().min(20).optional(),
  contentType: z.nativeEnum(FeedPostType).optional(),
  coverImage: z.union([z.string().url(), z.literal('')]).optional(),
  tags: z.array(z.string()).optional(),
  isFeatured: z.boolean().optional(),
  feedCategoryId: z.string().uuid().nullable().optional(),
  status: z.nativeEnum(FeedPostStatus).optional(),
  // SEO alanları görüntüsel/meta amaçlıdır — sınırı aşan bir değer geldiğinde
  // kaydı reddetmek yerine sessizce kırpılır (eski AI taslakları bu sınırları
  // aşabiliyordu ve reddedilme "Geçersiz veri" hatasına yol açıyordu).
  seo: z
    .object({
      title: z
        .string()
        .optional()
        .transform((v) => v?.slice(0, 70)),
      description: z
        .string()
        .optional()
        .transform((v) => v?.slice(0, 200)),
      keywords: z.array(z.string().max(40)).max(12).optional()
    })
    .optional(),
  media: z.array(mediaSchema).optional(),
  aiProvider: z.string().max(40).optional().nullable(),
  aiModel: z.string().max(80).optional().nullable(),
  aiMetadata: z.record(z.string(), z.unknown()).optional(),
  readingTimeMinutes: z.number().int().min(1).max(60).optional()
});

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(_request: NextRequest, { params }: RouteParams) {
  const guard = await guardAdminRead('feed.view');
  if ('error' in guard) return guard.error;

  const { id } = await params;
  const post = await getAdminFeedPostById(id);
  if (!post) {
    return NextResponse.json({ error: 'Haber bulunamadı' }, { status: 404 });
  }
  return NextResponse.json({ post });
}

export async function PATCH(request: NextRequest, { params }: RouteParams) {
  const guard = await guardAdminMutation(request, 'feed.manage');
  if ('error' in guard) return guard.error;

  const { id } = await params;
  const parsed = updateSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json(
      { error: zodErrorMessage(parsed.error), details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  try {
    const data = { ...parsed.data };
    if (data.coverImage !== undefined) {
      if (isMissingFeedCoverImage(data.coverImage)) {
        data.coverImage = '';
      } else {
        const normalized = await normalizeCoverImageUrl(data.coverImage);
        if (normalized) data.coverImage = normalized;
      }
    }
    const result = await updateAdminFeedPost(id, data, guard.ctx.session.uid);
    revalidatePublicFeedSurfaces([result.slug]);
    return NextResponse.json({ success: true, slug: result.slug });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Güncellenemedi';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function DELETE(request: NextRequest, { params }: RouteParams) {
  const guard = await guardAdminMutation(request, 'feed.manage');
  if ('error' in guard) return guard.error;

  const { id } = await params;
  await ensureDbConnection();
  await prisma.feedPost.update({
    where: { id },
    data: { deletedAt: new Date(), status: 'archived' }
  });
  revalidatePublicFeedSurfaces();
  return NextResponse.json({ success: true });
}
