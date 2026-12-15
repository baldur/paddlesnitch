// Trials and courses, typed for the app. Routes and pages read and write course
// and trial metadata through these, never by key (see @paddlesnitch/core/catalogue for
// why these list folders instead of everything under trials/).
import { listTrialRecords, listCourseRecords, getCourseRecord, saveCourseRecord, getTrialRecord, saveTrialRecord } from '@paddlesnitch/core/catalogue'
export { listCourseTrials, listOpenTrials, listTrialsCreatedBy, listCoursesCreatedBy } from '@paddlesnitch/core/catalogue'
import type { TrialMetadata, CourseMetadata } from '@/lib/types'

export const listTrials = () => listTrialRecords()
export const listCourses = () => listCourseRecords()
export const getCourse = (courseId: string) => getCourseRecord(courseId)
export const saveCourse = (course: CourseMetadata) => saveCourseRecord(course)
export const getTrial = (trialId: string) => getTrialRecord(trialId)
export const saveTrial = (trial: TrialMetadata) => saveTrialRecord(trial)
