"use client";

import React, { useState } from "react";
import { PARENT_GUARDIAN_RELATIONSHIPS } from "../name-format";

export function RelationshipField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [custom, setCustom] = useState(false);
  const known = PARENT_GUARDIAN_RELATIONSHIPS.some(option => option === value);
  const isCustom = custom || Boolean(value && !known);
  return <div style={{ display: "grid", gap: "0.5rem" }}>
    <label className="melo-field-label">Relationship
      <select className="melo-field-control" value={isCustom ? "custom" : value} onChange={event => {
        setCustom(event.target.value === "custom");
        onChange(event.target.value === "custom" ? "" : event.target.value);
      }}>
        <option value="">Unspecified</option>
        {PARENT_GUARDIAN_RELATIONSHIPS.map(option => <option key={option} value={option}>{option}</option>)}
        <option value="custom">Custom relationship</option>
      </select>
    </label>
    {isCustom && <label className="melo-field-label">Custom relationship
      <input className="melo-field-control" value={value} onChange={event => onChange(event.target.value)} />
    </label>}
  </div>;
}
