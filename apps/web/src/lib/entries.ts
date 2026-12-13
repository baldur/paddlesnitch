// Time-trial entries, typed for the app. Where they are stored is
// @paddlesnitch/core/entry-store's business; this module adds the entry type
// and the permalink lookup (/att/entries/{entryId}, #105).

import { nanoid } from 'nanoid'
import {
  saveEntryRecord, getEntryRecord, updateEntryRecord, findEntryRef, listTrialEntries as listTrialEntryRecords,
  listUserEntries as listUserEntryRecords, saveFailedUpload as saveFailedUploadRecord, type EntryRef,
} from '@paddlesnitch/core/entry-store'
import type { ProcessedResult, BoatClass, CrewMember, EntryConditions } from './types'

export type { EntryRef }

export type StoredEntry = {
  entryId: string
  userId: string
  displayName: string
  submittedAt: string
  filename: string
  raceDate: string
  boatClass: BoatClass
  crew: CrewMember[]
  result: ProcessedResult
  conditions?: EntryConditions
  // Paddler's private note about this entry (#105). Only the owner can read or
  // write it — never included in payloads sent to other viewers.
  note?: string
}

export type ResolvedEntry = {
  trialId: string
  ref: EntryRef
  entry: StoredEntry
}

/** Stores a new entry with its parsed track (CSV, never the uploaded file). */
export async function saveEntry(trialId: string, entry: StoredEntry, traceCsv: string): Promise<void> {
  await saveEntryRecord({ trialId, userId: entry.userId, entryId: entry.entryId }, entry, traceCsv)
}

/** One entry's stored result, or null when there's none. */
export function getEntry(trialId: string, userId: string, entryId: string): Promise<StoredEntry | null> {
  return getEntryRecord<StoredEntry>({ trialId, userId, entryId })
}

/** Every entry in a trial. */
export const listTrialEntries = (trialId: string) => listTrialEntryRecords<StoredEntry>(trialId)

/** Every entry a paddler has submitted, in any trial, with where it is. */
export const listUserEntries = (userId: string) => listUserEntryRecords<StoredEntry>(userId)

/**
 * Keeps the full track and course of an upload that didn't match the course,
 * so the failure can be reproduced offline (#66). Account export and erasure
 * cover these like entries.
 */
export async function saveFailedUpload(trialId: string, userId: string, diagnostic: Record<string, unknown>): Promise<void> {
  await saveFailedUploadRecord(trialId, userId, nanoid(), diagnostic)
}

/** An entry from its id alone (the permalink). */
export async function resolveEntry(entryId: string): Promise<ResolvedEntry | null> {
  const ref = await findEntryRef(entryId)
  if (!ref) return null
  const entry = await getEntryRecord<StoredEntry>(ref)
  return entry ? { trialId: ref.trialId, ref, entry } : null
}

// Persists the note onto the entry's result, preserving everything else.
export async function setEntryNote(resolved: ResolvedEntry, note: string): Promise<StoredEntry> {
  const next: StoredEntry = { ...resolved.entry }
  if (note.trim()) next.note = note
  else delete next.note
  await updateEntryRecord(resolved.ref, next)
  return next
}
