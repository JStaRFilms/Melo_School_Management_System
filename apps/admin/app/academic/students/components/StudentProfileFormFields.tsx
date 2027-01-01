"use client";

import { cleanPhoneInput } from "@school/shared";
import type { ReactNode } from "react";
import { workspaceInputClass } from "@school/ui";
import { studentTextButtonClass } from "./studentEditorStyles";
import type { ClassSummary } from "./types";

interface StudentProfileFormFieldsProps {
  firstName: string;
  middleName: string;
  fullName: string;
  structuredName: boolean;
  onMiddleNameChange: (value: string) => void;
  onFullNameChange: (value: string) => void;
  onStructuredNameChange: (value: boolean) => void;
  onNameBlur: () => void;
  addressMode: "residential" | "different" | "legacy";
  onAddressModeChange: (value: "residential" | "different" | "legacy") => void;
  emergencyContactMode: "primary" | "override" | "legacy";
  onEmergencyContactModeChange: (value: "primary" | "override" | "legacy") => void;
  lastName: string;
  admissionNumber: string;
  classId: string;
  houseName: string;
  gender: string;
  dateOfBirth: string;
  guardianName: string;
  guardianPhone: string;
  address: string;
  classes: ClassSummary[];
  placementDisabled?: boolean;
  section?: "placement" | "identity";
  onFirstNameChange: (value: string) => void;
  onLastNameChange: (value: string) => void;
  onAdmissionNumberChange: (value: string) => void;
  onClassIdChange: (value: string) => void;
  onHouseNameChange: (value: string) => void;
  onGenderChange: (value: string) => void;
  onDateOfBirthChange: (value: string) => void;
  onGuardianNameChange: (value: string) => void;
  onGuardianPhoneChange: (value: string) => void;
  onAddressChange: (value: string) => void;
}

export function StudentProfileFormFields({
  firstName, middleName, fullName, structuredName, onMiddleNameChange, onFullNameChange, onStructuredNameChange, onNameBlur,
  addressMode, onAddressModeChange, emergencyContactMode, onEmergencyContactModeChange,
  lastName,
  admissionNumber,
  classId,
  houseName,
  gender,
  dateOfBirth,
  guardianName,
  guardianPhone,
  address,
  classes,
  placementDisabled = false,
  section,
  onFirstNameChange,
  onLastNameChange,
  onAdmissionNumberChange,
  onClassIdChange,
  onHouseNameChange,
  onGenderChange,
  onDateOfBirthChange,
  onGuardianNameChange,
  onGuardianPhoneChange,
  onAddressChange,
}: StudentProfileFormFieldsProps) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {section !== "placement" && <>{!structuredName ? <div className="space-y-1 sm:col-span-2"><Field label="Full name"><input value={fullName} onChange={event => onFullNameChange(event.target.value)} className={workspaceInputClass} /></Field><button type="button" className={studentTextButtonClass} onClick={() => onStructuredNameChange(true)}>Enter name parts</button></div> : <>
      <p className="flex flex-wrap items-center gap-x-2 text-xs text-ui-fg-muted sm:col-span-2">Recorded name: {fullName}<button type="button" className={studentTextButtonClass} onClick={() => onStructuredNameChange(false)}>Use full name</button></p>
      <Field label="First name">
        <input
          onBlur={onNameBlur}
          value={firstName}
          onChange={(event) => onFirstNameChange(event.target.value)}
          className={workspaceInputClass}
          placeholder="First name"
        />
      </Field>
      <Field label="Middle name (optional)"><input value={middleName} onChange={event => onMiddleNameChange(event.target.value)} onBlur={onNameBlur} className={workspaceInputClass} /></Field>
      <Field label="Last name">
        <input
          value={lastName}
          onChange={(event) => onLastNameChange(event.target.value)}
          className={workspaceInputClass}
          placeholder="Last name"
        />
      </Field>
      </>}
      <Field label="Admission number">
        <input
          value={admissionNumber}
          onChange={(event) => onAdmissionNumberChange(event.target.value)}
          className={workspaceInputClass}
          placeholder="4A-..."
        />
      </Field></>}
      {section !== "identity" && <><Field label="Active class">
        <select
          value={classId}
          disabled={placementDisabled}
          onChange={(event) => onClassIdChange(event.target.value)}
          className={workspaceInputClass}
        >
          {classes.map((classDoc) => (
            <option key={classDoc._id} value={classDoc._id}>
              {classDoc.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="House group">
        <input
          value={houseName}
          onChange={(event) => onHouseNameChange(event.target.value)}
          className={workspaceInputClass}
          placeholder="e.g. Blue House"
        />
      </Field></>}
      {section !== "placement" && <><Field label="Gender">
        <select
          value={gender}
          onChange={(event) => onGenderChange(event.target.value)}
          className={workspaceInputClass}
        >
          <option value="">Select</option>
          <option value="Male">Male</option>
          <option value="Female">Female</option>
        </select>
      </Field>
      <Field label="Date of birth">
        <input
          type="date"
          max={new Date().toISOString().split("T")[0]}
          value={dateOfBirth}
          onChange={(event) => onDateOfBirthChange(event.target.value)}
          className={workspaceInputClass}
        />
      </Field>
      <Field label="Emergency contact source"><select value={emergencyContactMode} onChange={event => onEmergencyContactModeChange(event.target.value === "primary" ? "primary" : event.target.value === "override" ? "override" : "legacy")} className={workspaceInputClass}><option value="primary">Household primary contact</option><option value="override">Different emergency contact</option><option value="legacy">Previously recorded guardian details</option></select></Field>
      {emergencyContactMode === "legacy" && <p className="text-xs text-ui-fg-muted">Previously recorded guardian details are separate from the linked contact. Unrelated edits retain them.</p>}
      {emergencyContactMode !== "primary" && <><Field label="Guardian name">
        <input
          value={guardianName}
          onChange={(event) => onGuardianNameChange(event.target.value)}
          className={workspaceInputClass}
          placeholder="Parent/Guardian"
        />
      </Field>
      <Field label="Contact phone">
        <input
          type="tel"
          inputMode="tel"
          value={guardianPhone}
          onChange={(event) => onGuardianPhoneChange(cleanPhoneInput(event.target.value))}
          className={workspaceInputClass}
          placeholder="+234..."
        />
      </Field>
      </>}
      <Field label="Address source"><select className={workspaceInputClass} value={addressMode} onChange={event => onAddressModeChange(event.target.value === "residential" ? "residential" : event.target.value === "different" ? "different" : "legacy")}><option value="residential">Household residential address</option><option value="different">Different address</option><option value="legacy">Retain recorded address</option></select></Field>
      {addressMode !== "residential" && <Field label="Living address">
        <input
          value={address}
          onChange={(event) => onAddressChange(event.target.value)}
          className={workspaceInputClass}
          placeholder="Residential address"
        />
      </Field>}</>}
    </div>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="block space-y-1">
      <span className="block text-xs font-extrabold text-ui-fg">
        {label}
      </span>
      {children}
    </label>
  );
}
