import { useEffect, useRef, useState } from 'preact/hooks';
import { pl } from '../../i18n/pl';
import {
  refreshLiveDrop,
  subscribeLiveDrop,
  type LiveDropSnapshot,
} from '../../lib/client/live-drop-store';
import { formatCountdownParts, getServerNowMs } from '../../lib/client/server-clock';
import { formatWarsawDateTime, type DropState } from '../../lib/domain/drop-state';

interface InitialDropSummary {
  title: string;
  opensAt: string | number;
  closesAt: string | number | null;
}

interface Props {
  initialState: DropState;
  initialOnlyHeld: boolean;
  initialDrop: InitialDropSummary | null;
  availableUnits?: number;
  compact?: boolean;
}

const TONE_CLASSES = {
  neutral: 'bg-[var(--bg-sunken)] text-[var(--text-secondary)] border-[var(--border-subtle)]',
  accent: 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--border-subtle)]',
  ok: 'bg-[var(--status-ok-bg)] text-[var(--status-ok-text)] border-transparent',
  warn: 'bg-[var(--status-warn-bg)] text-[var(--status-warn-text)] border-transparent',
  danger: 'bg-[var(--status-danger-bg)] text-[var(--status-danger-text)] border-transparent',
} as const;

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export default function DropStatus({
  initialState,
  initialOnlyHeld,
  initialDrop,
  availableUnits,
  compact = false,
}: Props) {
  const [live, setLive] = useState<LiveDropSnapshot | null>(null);
  const [remainingMs, setRemainingMs] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const prevStateRef = useRef<DropState>(initialState);

  useEffect(() => {
    return subscribeLiveDrop((next) => {
      setLive(next);
    });
  }, []);

  const state: DropState = live?.state ?? initialState;
  const onlyHeld = live ? live.onlyHeld : initialOnlyHeld;
  const drop = live?.drop
    ? {
        title: live.drop.title,
        opensAt: live.drop.opensAt,
        closesAt: live.drop.closesAt,
      }
    : initialDrop;

  useEffect(() => {
    if (prevStateRef.current === 'upcoming' && state === 'live') {
      setAnnouncement(pl.countdown.liveAnnounce);
    }
    prevStateRef.current = state;
  }, [state]);

  useEffect(() => {
    if (!drop || (state !== 'upcoming' && state !== 'live')) {
      setRemainingMs(null);
      return;
    }

    const targetMs =
      state === 'upcoming'
        ? typeof drop.opensAt === 'number'
          ? drop.opensAt
          : Date.parse(drop.opensAt)
        : drop.closesAt === null
          ? null
          : typeof drop.closesAt === 'number'
            ? drop.closesAt
            : Date.parse(drop.closesAt);

    if (targetMs === null) {
      setRemainingMs(null);
      return;
    }

    let firedBoundaryRefresh = false;

    const tick = () => {
      if (document.visibilityState !== 'visible') return;
      const diff = targetMs - getServerNowMs();
      setRemainingMs(Math.max(0, diff));
      if (state === 'upcoming' && diff <= 0 && !firedBoundaryRefresh) {
        firedBoundaryRefresh = true;
        void refreshLiveDrop();
      }
    };

    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [state, drop?.opensAt, drop?.closesAt]);

  let tone: keyof typeof TONE_CLASSES = 'neutral';
  let badgeText: string = pl.dropStates.none.badge;
  let heading: string = pl.dropStates.none.title;
  let description: string = pl.dropStates.none.description;
  let scheduleLine: string = pl.dropStates.none.scheduleEmpty;

  if (drop) {
    heading = drop.title;
    const opensText = formatWarsawDateTime(drop.opensAt);
    const closesText = drop.closesAt !== null ? formatWarsawDateTime(drop.closesAt) : null;

    if (state === 'upcoming') {
      tone = 'accent';
      badgeText = pl.dropStates.upcoming.badge;
      description = pl.dropStates.upcoming.description;
      scheduleLine = `${pl.dropStates.upcoming.opensPrefix}: ${opensText}`;
    } else if (state === 'live') {
      tone = 'ok';
      badgeText = pl.dropStates.live.badge;
      description = pl.dropStates.live.description;
      scheduleLine = closesText
        ? `${pl.dropStates.live.closesPrefix}: ${closesText}`
        : `${pl.dropStates.live.opensPrefix}: ${opensText}`;
    } else if (state === 'paused') {
      tone = 'warn';
      badgeText = pl.dropStates.paused.badge;
      description = pl.dropStates.paused.description;
      scheduleLine = closesText
        ? `${pl.dropStates.paused.opensPrefix}: ${opensText} – ${closesText}`
        : `${pl.dropStates.paused.opensPrefix}: ${opensText}`;
    } else if (state === 'sold_out') {
      tone = onlyHeld ? 'warn' : 'danger';
      badgeText = onlyHeld ? pl.dropStates.soldOut.heldBadge : pl.dropStates.soldOut.badge;
      description = onlyHeld
        ? pl.dropStates.soldOut.heldDescription
        : pl.dropStates.soldOut.description;
      scheduleLine = closesText ? `${pl.dropStates.live.closesPrefix}: ${closesText}` : opensText;
    } else if (state === 'closed') {
      tone = 'neutral';
      badgeText = pl.dropStates.closed.badge;
      description = pl.dropStates.closed.description;
      scheduleLine = closesText
        ? `${pl.dropStates.closed.closesPrefix}: ${closesText}`
        : `${pl.dropStates.closed.opensPrefix}: ${opensText}`;
    }
  }

  const countdownParts = remainingMs !== null ? formatCountdownParts(remainingMs) : null;
  const countdownText =
    countdownParts && (state === 'upcoming' || state === 'live')
      ? `${state === 'upcoming' ? pl.countdown.startsIn : pl.countdown.endsIn}: ${
          countdownParts.days > 0 ? `${countdownParts.days}${pl.countdown.daysShort} ` : ''
        }${pad2(countdownParts.hours)}${pl.countdown.hoursShort} ${pad2(countdownParts.minutes)}${pl.countdown.minutesShort} ${pad2(countdownParts.seconds)}${pl.countdown.secondsShort}`
      : '';

  return (
    <div data-drop-header data-drop-state={state} class="space-y-0">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span
          class={[
            'tabular-nums inline-flex min-h-7 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold tracking-wide',
            TONE_CLASSES[tone],
          ].join(' ')}
        >
          {badgeText}
        </span>
        {state === 'live' && typeof availableUnits === 'number' && availableUnits > 0 && (
          <span class="tabular-nums text-xs font-semibold text-[var(--text-secondary)]">
            {availableUnits} {pl.dropStates.live.unitsLabel}
          </span>
        )}
      </div>

      <p
        class={[
          'mt-3 font-semibold text-[var(--text-primary)]',
          compact ? 'text-[var(--text-base)]' : 'text-[var(--text-lg)]',
        ].join(' ')}
      >
        {heading}
      </p>

      <p class="mt-1 text-sm text-[var(--text-secondary)]">{description}</p>

      <p class="tabular-nums mt-3 min-h-[1.35rem] text-xs font-medium text-[var(--text-muted)]">
        {scheduleLine}
      </p>

      <p
        aria-hidden="true"
        data-drop-countdown
        class="tabular-nums mt-1 min-h-[1.25rem] text-xs font-semibold text-[var(--accent)]"
      >
        {countdownText}
      </p>

      <span class="sr-only" aria-live="polite">
        {announcement}
      </span>
    </div>
  );
}
