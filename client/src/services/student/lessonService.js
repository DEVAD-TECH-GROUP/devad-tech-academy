
import api from "../../api/Api";

// ============================================================
// COURSE CURRICULUM
// ============================================================

export const getCurriculum = (courseId) =>
  api.get(`/student/lessons/${courseId}/curriculum`);

// ============================================================
// LESSON CONTENT
// ============================================================

export const getLesson = (lessonId) =>
  api.get(`/student/lessons/${lessonId}`);

// ============================================================
// LESSON MEDIA
// ============================================================

export const getLessonVideo = (lessonId) =>
  api.get(`/student/lessons/${lessonId}/video`);

export const getResourceDownload = (resourceId) =>
  api.get(`/student/lessons/resources/${resourceId}/download`);

// ============================================================
// LESSON PROGRESS
// ============================================================

export const saveLessonProgress = (lessonId, payload) =>
  api.post(`/student/lessons/${lessonId}/progress`, payload);

export const completeLesson = (lessonId) =>
  api.post(`/student/lessons/${lessonId}/complete`);
