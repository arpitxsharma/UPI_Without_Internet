interface ActivityLogProps {
  entries: string[];
  onClear: () => void;
}

export function ActivityLog({ entries, onClear }: ActivityLogProps) {
  return (
    <section className="card" aria-labelledby="log-heading">
      <div className="card-header">
        <h2 id="log-heading" className="card-title">Activity Log</h2>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onClear}>
          Clear Log
        </button>
      </div>
      <pre className="activity-log">{entries.length > 0 ? entries.join('\n') : 'Ready.'}</pre>
    </section>
  );
}
