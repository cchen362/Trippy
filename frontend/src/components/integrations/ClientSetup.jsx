import { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { CLIENTS, TOKEN_PLACEHOLDER } from './clients.js';
import CopyBlock from './CopyBlock.jsx';

export default function ClientSetup({ address, token }) {
  const [openId, setOpenId] = useState(null);
  const baseId = useId();

  if (!address) {
    return (
      <p className="font-body text-lg" style={{ color: 'var(--cream-dim)' }}>
        Connecting is switched off on this server.
      </p>
    );
  }

  return (
    <div>
      <div className="integration-list">
        {CLIENTS.map((client) => {
          const expanded = openId === client.id;
          const stepsId = `${baseId}-${client.id}`;
          return (
            <div key={client.id} className="integration-item">
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={expanded ? stepsId : undefined}
                onClick={() => setOpenId(expanded ? null : client.id)}
                className="integration-client"
              >
                {client.name}
                <ChevronDown size={16} aria-hidden="true" />
              </button>
              {expanded && (
                <ol id={stepsId} className="space-y-4 px-4 pb-4">
                  {client.steps({ address, token: token || TOKEN_PLACEHOLDER }).map((step, index) => (
                    <li key={step.text} className="flex gap-3">
                      <span className="font-mono text-[11px] pt-1 shrink-0" style={{ color: 'var(--cream-mute)' }}>
                        {index + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="font-body text-[17px] leading-snug" style={{ color: 'var(--cream-dim)' }}>
                          {step.text}
                        </p>
                        {step.code && (
                          <div className="mt-2">
                            <CopyBlock value={step.code} label={step.copyLabel} />
                          </div>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          );
        })}
      </div>
      <p className="font-body text-base mt-3" style={{ color: 'var(--cream-dim)' }}>
        The Claude and ChatGPT apps connect by signing in, which Trippy does not offer yet.
      </p>
    </div>
  );
}
