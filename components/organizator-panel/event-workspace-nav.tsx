import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { eventWorkspaceTabs, type EventWorkspaceTab } from '@/lib/organizator/event-workspace';
import { cn } from '@/lib/utils';

/**
 * Etkinlik çalışma alanı üst gezinmesi — etkinlik bağlamını korur.
 * Bağlantı listesi (sekme rolü değil): her sekme ayrı, doğrudan URL'li sayfa.
 */
export function EventWorkspaceNav({
  eventId,
  eventTitle,
  active,
  className
}: {
  eventId: string;
  eventTitle: string;
  active: EventWorkspaceTab;
  className?: string;
}) {
  const tabs = eventWorkspaceTabs(eventId);
  return (
    <div className={cn('space-y-3', className)}>
      <div className="flex min-w-0 items-center gap-2 text-sm">
        <Link
          href="/organizator-panel/etkinlikler"
          className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:shadow-[var(--shadow-focus)]"
        >
          <ChevronLeft className="size-4" aria-hidden />
          Etkinliklerim
        </Link>
        <span className="text-muted-foreground" aria-hidden>
          /
        </span>
        <span className="truncate font-medium text-foreground" title={eventTitle}>
          {eventTitle}
        </span>
      </div>
      <nav aria-label="Etkinlik çalışma alanı" className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <ul className="flex min-w-max gap-1 border-b border-border">
          {tabs.map((tab) => {
            const isActive = tab.id === active;
            return (
              <li key={tab.id}>
                <Link
                  href={tab.href}
                  aria-current={isActive ? 'page' : undefined}
                  className={cn(
                    '-mb-px inline-flex min-h-11 items-center border-b-2 px-3 text-sm font-medium outline-none transition-colors focus-visible:shadow-[var(--shadow-focus)]',
                    isActive
                      ? 'border-primary text-foreground'
                      : 'border-transparent text-muted-foreground hover:text-foreground'
                  )}
                >
                  {tab.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
