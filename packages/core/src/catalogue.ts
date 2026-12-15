// Where trials and courses are, and a user's entries in them. Every page that
// listed trials or courses used to list the whole trials/ (or courses/)
// prefix, which holds every entry of every trial (result, trace, failed
// uploads, leaderboard), and filter it in place, each with its own filter.
// These list the trial and course folders only (S3's delimiter), so the cost
// follows the number of trials, not the number of races ever uploaded.
//
// Callers ask for what they mean (a course's trials, the open ones, someone's)
// rather than filtering the whole list, so a later index changes this file only.
// Permission filters stay with the callers.
//
// The records are the data model's Trial and Course (./model). A trial's
// entries and failed uploads are entry-store's.
import { listKeys, listPrefixes, getJson, putJson, deleteObjects } from './storage'
import { eraseTrialEntries } from './entry-store'
import type { Trial, Course } from './model'

const trialMetaKey = (trialId: string) => `trials/${trialId}/metadata.json`
const courseMetaKey = (courseId: string) => `courses/${courseId}/metadata.json`

/** Every trial's id. */
export const listTrialIds = () => listPrefixes('trials/')

/** Every trial's metadata. */
export async function listTrialRecords(): Promise<Trial[]> {
  return readAll<Trial>((await listTrialIds()).map(trialMetaKey))
}

/** The trials run on this course. */
export async function listCourseTrials(courseId: string): Promise<Trial[]> {
  return (await listTrialRecords()).filter(t => t.courseId === courseId)
}

/** The trials still taking entries. */
export async function listOpenTrials(): Promise<Trial[]> {
  return (await listTrialRecords()).filter(t => t.status === 'open')
}

/** The trials this user created. */
export async function listTrialsCreatedBy(userId: string): Promise<Trial[]> {
  return (await listTrialRecords()).filter(t => t.adminUserId === userId)
}

/** The courses this user created. */
export async function listCoursesCreatedBy(userId: string): Promise<Course[]> {
  return (await listCourseRecords()).filter(c => c.adminUserId === userId)
}

/** One trial's metadata, or null when there's no such trial. */
export function getTrialRecord(trialId: string): Promise<Trial | null> {
  return getJson<Trial>(trialMetaKey(trialId))
}

/** Store a trial's metadata (creates or replaces it). */
export async function saveTrialRecord(trial: Trial): Promise<void> {
  await putJson(trialMetaKey(trial.id), trial)
}

/** One course's metadata, or null when there's no such course. */
export function getCourseRecord(courseId: string): Promise<Course | null> {
  return getJson<Course>(courseMetaKey(courseId))
}

/** Store a course's metadata (creates or replaces it). */
export async function saveCourseRecord(course: Course): Promise<void> {
  await putJson(courseMetaKey(course.id), course)
}

/** Every course's metadata. */
export async function listCourseRecords(): Promise<Course[]> {
  return readAll<Course>((await listPrefixes('courses/')).map(courseMetaKey))
}

// The records at these keys, in parallel; a missing one is left out.
async function readAll<T>(keys: string[]): Promise<T[]> {
  const out: T[] = []
  for (const r of await Promise.all(keys.map(k => getJson<T>(k)))) if (r !== null) out.push(r as T)
  return out
}

/** Deletes these trials whole: metadata, leaderboard, every entry by anyone. */
export async function eraseTrials(trialIds: string[]): Promise<void> {
  await eraseTrialEntries(trialIds)
  await deleteObjects((await Promise.all(trialIds.map(id => listKeys(`trials/${id}/`)))).flat())
}

/** Deletes these courses' metadata. */
export async function deleteCourseRecords(courseIds: string[]): Promise<void> {
  await deleteObjects(courseIds.map(courseMetaKey))
}
