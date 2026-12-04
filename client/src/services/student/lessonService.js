import api from "../../api/Api";

// Modules, lessons, lock state, progress and resume lesson
export const getCurriculum = (courseId) =>
  api.get(`/student/learning/courses/${courseId}/curriculum`);

// Lesson content (sanitized) + saved progress
export const getLesson = (lessonId) =>
  api.get(`/student/lessons/${lessonId}`);

// Authorized signed video URL
export const getLessonVideo = (lessonId) =>
  api.get(`/student/lessons/${lessonId}/video`);

// Save watch progress
export const saveLessonProgress = (lessonId, payload) =>
  api.post(`/student/lessons/${lessonId}/progress`, payload);

// Mark lesson complete
export const completeLesson = (lessonId) =>
  api.post(`/student/lessons/${lessonId}/complete`);

// Temporary download URL for a resource
export const getResourceDownload = (resourceId) =>
  api.get(`/student/lessons/resources/${resourceId}/download`);
