'use client';

import { useEffect } from 'react';

/**
 * Haber görüntülenmesini ziyaretçi tarafında bir kez kaydeder.
 * Sayfa ISR ile önbellekli olduğundan sayaç sunucu render'ında artırılamaz.
 * Aynı sekmede aynı haber tekrar sayılmaz (sessionStorage).
 */
export function FeedViewTracker({ postId }: { postId: string }) {
  useEffect(() => {
    const key = `bf:feed-view:${postId}`;
    try {
      if (window.sessionStorage.getItem(key)) return;
      window.sessionStorage.setItem(key, '1');
    } catch {
      /* gizli mod / depolama kapalı — yine de bir kez gönder */
    }
    void fetch(`/api/feed/${postId}/view`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
      credentials: 'same-origin',
      keepalive: true
    }).catch(() => {});
  }, [postId]);

  return null;
}
