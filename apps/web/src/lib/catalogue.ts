// Trials and courses, typed for the app. Routes and pages read and write course
// and trial metadata through these, never by key (see @paddlesnitch/core/catalogue for
// why these list folders instead of everything under trials/).
import { listTrialRecords, listCourseRecords, getCourseRecord, saveCourseRecord, getTrialRecord, saveTrialRecord } from '@paddlesnitch/core/catalogue'
import type { TrialMetadata, CourseMetadata } from '@/lib/types'

export { listUserEntryResultKeys, listUserFailedUploadKeys, trialMetaKey, courseMetaKey } from '@paddlesnitch/core/catalogue'

export const listTrials = () => listTrialRecords<TrialMetadata>()
export const listCourses = () => listCourseRecords<CourseMetadata>()
export const getCourse = (courseId: string) => getCourseRecord<CourseMetadata>(courseId)
export const saveCourse = (course: CourseMetadata) => saveCourseRecord(course)
export const getTrial = (trialId: string) => getTrialRecord<TrialMetadata>(trialId)
export const saveTrial = (trial: TrialMetadata) => saveTrialRecord(trial)
