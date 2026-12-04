
import api from "../../api/Api";

// ============================================================
// COURSE CURRICULUM
// ============================================================

// Modules, lessons, lock state, progress and resume lesson.
export const getCurriculum = (courseId) =>
  api.get(`/student/lessons/${courseId}/curriculum`);

// ============================================================
// LESSON CONTENT
// ============================================================

// Lesson content (sanitized) + saved progress.
export const getLesson = (lessonId) =>
  api.get(`/student/lessons/${lessonId}`);

// ============================================================
// LESSON MEDIA
// ============================================================

// Authorized signed video URL.
export const getLessonVideo = (lessonId) =>
  api.get(`/student/lessons/${lessonId}/video`);

// Temporary download URL for a resource.
export const getResourceDownload = (resourceId) =>
  api.get(`/student/lessons/resources/${resourceId}/download`);

// ============================================================
// LESSON PROGRESS
// ============================================================

// Save watch progress.
export const saveLessonProgress = (lessonId, payload) =>
  api.post(`/student/lessons/${lessonId}/progress`, payload);

// Mark lesson complete.
export const completeLesson = (lessonId) =>
  api.post(`/student/lessons/${lessonId}/complete`);
