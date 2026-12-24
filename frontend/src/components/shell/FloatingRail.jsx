/* eslint-disable */
import { Fragment } from 'react';
import { NavLink } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

/*
 * Floating side navigation taken over from Clara so both apps look and move the same.
 *
 * groups:  array of item arrays, rendered with a small divider in between
 * item:    { key, label, icon, to?, end?, onClick?, active, badge?, testId? }
 * top:     element rendered above the first group (logo / switcher)
 * layoutId lets the active pill glide between items.
 */
export default function FloatingRail({ groups = [], top, layoutId = 'rail-active', className }) {
  const visibleGroups = groups.filter((g) => g && g.length);

  return (
    <aside
      className={cn(
        'hidden lg:flex fixed left-6 top-0 bottom-0 my-auto h-fit w-16 rounded-[32px] clara-rail',
        'max-h-[calc(100dvh-48px)] flex-col items-center gap-0.5 px-2.5 py-3 overflow-y-auto overflow-x-hidden scrollbar-hide',
        className
      )}
      data-testid="floating-rail"
    >
      {top && <div className="mb-2 flex justify-center">{top}</div>}

      {visibleGroups.map((group, gi) => (
        <Fragment key={gi}>
          {gi > 0 && <span className="my-1.5 h-px w-5 shrink-0 bg-zinc-200" />}
          {group.map((item) => (
            <RailItem key={item.key} item={item} layoutId={layoutId} />
          ))}
        </Fragment>
      ))}
    </aside>
  );
}

function RailItem({ item, layoutId }) {
  const Icon = item.icon;
  const base = 'relative w-[42px] h-[42px] shrink-0 rounded-full flex items-center justify-center transition-colors duration-200';
  const tone = item.active ? 'text-white is-active' : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100';

  const inner = (
    <>
      {item.active && (
        <motion.span
          layoutId={layoutId}
          className="absolute inset-0 rounded-full bg-slate-900 shadow-lg shadow-slate-900/25 clara-rail-pill"
          transition={{ type: 'spring', stiffness: 420, damping: 34 }}
        />
      )}
      <Icon className="relative w-[19px] h-[19px]" strokeWidth={1.8} />
      {item.badge > 0 && (
        <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#7380b6] text-white text-[10px] font-bold flex items-center justify-center ring-2 ring-white clara-rail-badge">
          {item.badge > 99 ? '99+' : item.badge}
        </span>
      )}
    </>
  );

  let trigger;
  if (item.to) {
    trigger = (
      <NavLink to={item.to} end={item.end} onClick={item.onClick} aria-label={item.label} className={cn(base, tone)} data-testid={item.testId}>
        {inner}
      </NavLink>
    );
  } else {
    trigger = (
      <button type="button" onClick={item.onClick} aria-label={item.label} className={cn(base, tone)} data-testid={item.testId}>
        {inner}
      </button>
    );
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>{trigger}</TooltipTrigger>
      <TooltipContent side="right" sideOffset={14} className="z-[90] rounded-xl px-3 py-1.5 text-[13px] font-semibold clara-tip">
        {item.label}
        {item.badge > 0 ? ` (${item.badge})` : ''}
      </TooltipContent>
    </Tooltip>
  );
}
