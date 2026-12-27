import { motion, AnimatePresence } from 'framer-motion';
import SuggestionCard from './SuggestionCard.jsx';
import { suggestionDetailKey } from './suggestionDetailKey.js';
import { CATEGORY_LABELS } from '../../utils/discoveryCategories.js';

// Shared card grid: wraps each SuggestionCard in a motion.div inside
// AnimatePresence so a successful report animates the card out (Wave 4
// §4.3) instead of it just vanishing on the next render.
export default function SuggestionGrid({
  items,
  days,
  onAddToDay,
  onReport,
  onOpenCopilot,
  selectedDetailKey,
  onDetailSelection,
  markFor,
  showMore,
  scopeKey,
}) {
  return (
    <div className="discovery-register-grid">
      <AnimatePresence key={scopeKey}>
        {items.map((suggestion, idx) => (
          <motion.div
            key={suggestion.save?.key ?? suggestion.id ?? suggestion.name ?? idx}
            className="discovery-register-grid-item"
            layout
            exit={{ opacity: 0, scale: 0.92 }}
            transition={{ duration: 0.2 }}
          >
            <SuggestionCard
              suggestion={suggestion}
              days={days}
              onAddToDay={onAddToDay}
              onReport={onReport}
              onOpenCopilot={onOpenCopilot}
              detailsOpen={selectedDetailKey === suggestionDetailKey(suggestion)}
              onDetailsChange={(open) => onDetailSelection(open ? suggestionDetailKey(suggestion) : null)}
              mark={markFor(suggestion)}
              savedLine={suggestion.save && {
                category: CATEGORY_LABELS[suggestion.category] ?? suggestion.category,
                unlisted: !suggestion.save.listed,
              }}
            />
          </motion.div>
        ))}
      </AnimatePresence>
      {showMore}
    </div>
  );
}
