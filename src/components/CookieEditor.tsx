import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import type { CookieEntry } from '../context/AppContext';

interface Props {
  cookies: CookieEntry[];
  onChange: (cookies: CookieEntry[]) => void;
}

export function CookieEditor({ cookies, onChange }: Props) {
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const [domain, setDomain] = useState('');

  const addCookie = () => {
    if (!name.trim() || !value.trim() || !domain.trim()) return;
    onChange([...cookies, { name: name.trim(), value: value.trim(), domain: domain.trim() }]);
    setName('');
    setValue('');
    setDomain('');
  };

  const removeCookie = (index: number) => {
    onChange(cookies.filter((_, i) => i !== index));
  };

  return (
    <div className="cookie-editor">
      <div className="cookie-list">
        {cookies.map((cookie, i) => (
          <div key={i} className="cookie-entry">
            <span>{cookie.name}={cookie.value} ({cookie.domain})</span>
            <button onClick={() => removeCookie(i)} type="button"><X size={12} /></button>
          </div>
        ))}
      </div>
      <div className="cookie-add">
        <input placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
        <input placeholder="Value" value={value} onChange={(e) => setValue(e.target.value)} />
        <input placeholder="Domain" value={domain} onChange={(e) => setDomain(e.target.value)} />
        <button onClick={addCookie} type="button"><Plus size={14} /> Add</button>
      </div>
    </div>
  );
}
