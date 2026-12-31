import { cloneElement, isValidElement, useRef } from 'react';

// Keep the short Global selector label separate from the billing mode name.
// Locked options also carry the Pro badge as their second child.
function segmentLabel(option, className) {
  if (option.value !== 'extreme' || !className.includes('tw-hosted-mode')) return option.label;
  if (!isValidElement(option.label)) return 'Best';
  return cloneElement(option.label, {}, 'Best', option.label.props.children[1]);
}

// A shared moving selection surface for task paths and setting depth.
export default function WorkspaceSegments({ label, value, options, onChange, className = '', disabled = false }) {
  const buttons = useRef([]);
  const index = Math.max(0, options.findIndex(option => option.value === value));
  function move(event, current) {
    const next = event.key === 'ArrowRight' ? (current + 1) % options.length
      : event.key === 'ArrowLeft' ? (current + options.length - 1) % options.length
        : event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    if (options[next].value !== value) onChange(options[next].value);
    buttons.current[next]?.focus();
  }
  return <div className={`tw-segmented ${className}`} role="group" aria-label={label} style={{ '--tw-segment-count': options.length, '--tw-segment-index': index }}>
    <span className="tw-segment-indicator" aria-hidden="true" />
    {options.map((option, i) => <button type="button" key={option.value} ref={element => { buttons.current[i] = element; }} aria-pressed={option.value === value} disabled={disabled} onClick={() => { if (option.value !== value) onChange(option.value); }} onKeyDown={event => move(event, i)}>{segmentLabel(option, className)}{option.suffix}</button>)}
  </div>;
}
