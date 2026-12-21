// Plan's rail: the faint gold line the day's cards, journey rows and arrival lines hang from. Plan's
// Timeline and the shared page's open day both draw it, so the two read as the same page.
export default function PlanRail({ children }) {
  return (
    <div className="relative pl-2">
      <div className="absolute left-[20px] top-0 bottom-0 w-px" style={{ background: 'linear-gradient(to bottom, rgba(201,168,76,0) 0%, rgba(201,168,76,0.35) 20%, rgba(201,168,76,0.35) 80%, rgba(201,168,76,0) 100%)' }} />
      {children}
    </div>
  );
}
