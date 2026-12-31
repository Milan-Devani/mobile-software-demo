import { useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import { usePortalMenu } from '../../hooks/usePortalMenu';

// Keep the editable input as the source of truth, even for values outside the list.
export function StockInput({ label, options, value = '', onChange, onBlur, name, ...props }) {
  const listId = useId();
  const anchor = useRef(null);
  const menu = useRef(null);
  const [open, setOpen] = useState(false);
  const [typing, setTyping] = useState(false);
  const [active, setActive] = useState(-1);
  const models = name === 'compatible_models';
  const entries = models ? value.split(/[,;\n]/) : [value];
  const query = entries.pop().trim().toLowerCase();
  const prior = entries.map(item => item.trim()).filter(Boolean);
  const taken = prior.map(item => item.toLowerCase());
  const choices = open ? options.filter(option => {
    const key = option.toLowerCase();
    if (taken.includes(key) || (prior.length && (key === 'universal' || taken.includes('universal')))) return false;
    if (props.maxLength && [...prior, option].join(', ').length > props.maxLength) return false;
    return !typing || key.includes(query);
  }) : [];
  const visible = choices.length > 0;
  usePortalMenu(visible, anchor, menu, setOpen, choices.length);

  const show = filtering => {
    setTyping(filtering);
    setActive(-1);
    setOpen(true);
  };
  const choose = option => {
    onChange([...prior, option].join(', '));
    setOpen(false);
  };
  const handleKey = event => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!visible) return show(false);
      const last = choices.length - 1;
      const next = event.key === 'ArrowDown' ? Math.min(active + 1, last) : active <= 0 ? last : active - 1;
      setActive(next);
      menu.current.children[next]?.scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter' && visible) {
      event.preventDefault();
      if (choices[active]) choose(choices[active]);
      else setOpen(false);
    }
  };
  return (
    <div ref={anchor} className="relative min-w-0">
      <input {...props} name={name} value={value} type="text" autoComplete="off"
        role="combobox" aria-label={label} aria-autocomplete="list" aria-expanded={visible}
        aria-controls={visible ? listId : undefined}
        aria-activedescendant={visible && choices[active] ? listId + '-' + active : undefined}
        onClick={() => show(false)} onKeyDown={handleKey}
        onBlur={() => { setOpen(false); onBlur?.(); }}
        onChange={event => { onChange(event.target.value); show(true); }}
        className="w-full min-w-0 pl-3 pr-8 py-2 spatial-input rounded-xl text-xs" />
      <button type="button" tabIndex={-1} aria-label={'Show suggestions for ' + label}
        onMouseDown={event => event.preventDefault()}
        onClick={() => {
          anchor.current.querySelector('input').focus();
          if (visible) setOpen(false);
          else show(false);
        }}
        className="absolute right-0 inset-y-0 px-2.5 text-[var(--spatial-text-muted)] cursor-pointer">
        <ChevronDown className={`w-4 h-4 transition-transform ${visible ? 'rotate-180 text-[var(--spatial-primary)]' : ''}`} />
      </button>
      {visible && createPortal(
        <div id={listId} ref={menu} role="listbox" aria-label={label}
          onMouseDown={event => event.preventDefault()}
          className="fixed z-[10050] spatial-dropdown-panel p-1.5 max-h-60 overflow-y-auto overscroll-contain custom-scrollbar">
          {choices.map((option, i) => {
            const selected = option.toLowerCase() === query;
            return (
              <div id={listId + '-' + i} key={option} role="option" aria-selected={selected}
                onClick={() => choose(option)}
                className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs cursor-pointer hover:bg-[var(--spatial-bg-card-hover)]
                  ${active === i ? 'bg-[var(--spatial-bg-card-hover)]' : ''}
                  ${selected ? 'font-semibold text-[var(--spatial-primary)]' : 'text-[var(--spatial-text-title)]'}`}>
                <span className="break-words min-w-0">{option}</span>
                {selected && <Check className="w-4 h-4 shrink-0" />}
              </div>
            );
          })}
        </div>, document.body
      )}
    </div>
  );
}
