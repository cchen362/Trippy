import { Reorder, motion, useDragControls } from 'framer-motion';
import { useEffect, useRef, useState } from 'react';
import JourneyRow from './JourneyRow.jsx';
import PlanArrivalLine from './PlanArrivalLine.jsx';
import StopCard from './StopCard.jsx';
import TransitStop from './TransitStop.jsx';
import useMediaQuery from '../../hooks/useMediaQuery.js';
import { placeLines, withFolded } from './planJourneys.js';

function TimelineItem({
  stop,
  index,
  expanded,
  onExpand,
  onDelete,
  onUpdate,
  days,
  onMove,
  onReorder,
  isCoarsePointer,
  onOpenCopilot,
  mapConfig,
  journeyRow,
}) {
  const dragControls = useDragControls();
  const dragHandleProps = {
    'aria-label': isCoarsePointer ? `Reorder ${stop.title}` : undefined,
    onPointerDown: (event) => {
      if (isCoarsePointer) {
        event.stopPropagation();
        dragControls.start(event);
      }
    },
  };

  return (
    <Reorder.Item
      value={stop}
      onDragEnd={onReorder}
      dragControls={dragControls}
      dragListener={!isCoarsePointer}
      as="div"
      className="list-none"
    >
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: index * 0.05 }}
      >
        {journeyRow ? (
          <JourneyRow
            stop={stop}
            journey={journeyRow.journey}
            legs={journeyRow.legs}
            landingStop={journeyRow.landingStop}
            expanded={expanded}
            onExpand={onExpand}
            onDelete={onDelete}
            dragHandleProps={dragHandleProps}
            mapConfig={mapConfig}
          />
        ) : stop.type === 'transit' ? (
          <TransitStop
            stop={stop}
            index={index}
            expanded={expanded}
            onExpand={onExpand}
            onDelete={onDelete}
            onUpdate={onUpdate}
            days={days}
            onMove={onMove}
            dragHandleProps={dragHandleProps}
            mapConfig={mapConfig}
          />
        ) : (
          <StopCard
            stop={stop}
            expanded={expanded}
            onToggle={onExpand}
            onDelete={onDelete}
            onUpdate={onUpdate}
            days={days}
            onMove={onMove}
            dragHandleProps={dragHandleProps}
            onOpenCopilot={onOpenCopilot}
            mapConfig={mapConfig}
          />
        )}
      </motion.div>
    </Reorder.Item>
  );
}

const NO_FOLDED = new Set();

export default function Timeline({ day, onReorder, saving, onDelete, onUpdate, days, onMove, onOpenCopilot, mapConfig, journeyPlan }) {
  const [expandedId, setExpandedId] = useState(null);
  const folded = journeyPlan?.folded || NO_FOLDED;
  const visibleStops = (day?.stops || []).filter((stop) => !folded.has(stop.id));
  const [items, setItems] = useState(visibleStops);
  const itemsRef = useRef(items);
  const isCoarsePointer = useMediaQuery('(pointer: coarse)');

  // D-40-11: a journey's other legs are folded into its row, so the list shows the day's stops without them.
  useEffect(() => {
    const nextItems = (day?.stops || []).filter((stop) => !folded.has(stop.id));
    itemsRef.current = nextItems;
    setItems(nextItems);
  }, [day, folded]);

  const handleReorder = (nextItems) => {
    itemsRef.current = nextItems;
    setItems(nextItems);
  };

  if (!day) return null;

  return (
    <div className="relative pl-2">
      <div className="absolute left-[20px] top-0 bottom-0 w-px" style={{ background: 'linear-gradient(to bottom, rgba(201,168,76,0) 0%, rgba(201,168,76,0.35) 20%, rgba(201,168,76,0.35) 80%, rgba(201,168,76,0) 100%)' }} />
      <Reorder.Group axis="y" values={items} onReorder={handleReorder} className="space-y-4">
        {placeLines(items, journeyPlan?.lines).map((entry) => {
          if (entry.kind === 'line') {
            const { line } = entry;
            return (
              <div key={`${line.kind}-${line.journey.id}`} className="list-none">
                <PlanArrivalLine line={line} />
              </div>
            );
          }
          const { stop } = entry;
          return (
            <TimelineItem
              key={stop.id}
              stop={stop}
              index={items.indexOf(stop)}
              expanded={expandedId === stop.id}
              onExpand={(id) => setExpandedId((current) => current === id ? null : id)}
              onDelete={onDelete}
              onUpdate={onUpdate}
              days={days}
              onMove={onMove}
              onReorder={() => onReorder(withFolded(itemsRef.current.map((item) => item.id), day.stops, folded))}
              isCoarsePointer={isCoarsePointer}
              onOpenCopilot={onOpenCopilot}
              mapConfig={mapConfig}
              journeyRow={journeyPlan?.rows.get(stop.id)}
            />
          );
        })}
      </Reorder.Group>
      {saving && (
        <p className="mt-4 font-mono text-[11px] tracking-[0.22em] uppercase" style={{ color: 'var(--cream-mute)' }}>
          Saving order...
        </p>
      )}
    </div>
  );
}
