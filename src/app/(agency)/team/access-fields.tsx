"use client";

import { useState } from "react";

type Props = { companies: { id: string; name: string }[]; owner: boolean; access: Record<string, string> };

export function AccessFields({ companies, owner, access }: Props) {
  const [all, setAll] = useState(owner);
  return (
    <fieldset>
      <legend className="label">الشركات</legend>
      <label className="flex min-h-10 items-center gap-2 text-sm">
        <input type="checkbox" name="owner" className="size-4 accent-petrol" checked={all} onChange={(event) => setAll(event.target.checked)} />
        مالك: كل الشركات والفريق
      </label>
      {!all && (
        <ul className="mt-1 divide-y divide-line">
          {companies.map(({ id, name }) => (
            <li key={id}>
              <label className="grid grid-cols-[1fr_10rem] items-center gap-3 py-2 text-sm">
                <span className="truncate">{name}</span>
                <select className="field" name={`access:${id}`} defaultValue={access[id] ?? ""}>
                  <option value="">مالوش دخول</option>
                  <option value="agent">موظف مبيعات</option>
                  <option value="admin">مدير</option>
                </select>
              </label>
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}
