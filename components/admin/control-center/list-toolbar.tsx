import { Pagination } from '@/components/ui/pagination';
import { buildListHref, rangeLabel, totalPages } from '@/lib/admin/list-params';

export { AdminListToolbar, type ToolbarSelect } from '@/components/admin/control-center/admin-list-toolbar';

export function AdminListFooter({
  basePath,
  current,
  page,
  shown,
  total
}: {
  basePath: string;
  current: Record<string, string | undefined>;
  page: number;
  shown: number;
  total: number;
}) {
  return (
    <div className="flex flex-col items-center justify-between gap-3 border-t border-border px-4 py-3 sm:flex-row">
      <p className="text-xs text-muted-foreground tabular-nums" aria-live="polite">
        {rangeLabel(page, shown, total)}
      </p>
      <Pagination
        page={page}
        totalPages={totalPages(total)}
        hrefFor={(p) => buildListHref(basePath, current, { sayfa: p })}
        label="Tablo sayfaları"
      />
    </div>
  );
}
