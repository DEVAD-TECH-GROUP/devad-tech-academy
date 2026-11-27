import api from "../../api/Api";

// GET all lessons belonging to a module
export const getLessons = (moduleId) =>
  api.get(`/instructor/lessons/${moduleId}/lessons`);

// GET one lesson
export const getLesson = (moduleId, lessonId) =>
  api.get(`/instructor/lessons/${moduleId}/lessons/${lessonId}`);

// CREATE lesson
export const createLesson = (moduleId, payload) =>
  api.post(`/instructor/lessons/${moduleId}/lessons`, payload);

// UPDATE lesson
export const updateLesson = (moduleId, lessonId, payload) =>
  api.put(
    `/instructor/lessons/${moduleId}/lessons/${lessonId}`,
    payload,
  );

// DELETE lesson
export const deleteLesson = (moduleId, lessonId) =>
  api.delete(`/instructor/lessons/${moduleId}/lessons/${lessonId}`);

// UPLOAD lesson video
export const uploadVideo = (lessonId, formData) =>
  api.post(
    `/instructor/lessons/${lessonId}/upload-video`,
    formData,
    {
      headers: {
        "Content-Type": "multipart/form-data",
      },
    }
  );

// UPLOAD lesson resource
export const uploadLessonResource = (lessonId, formData) =>
  api.post(
    `/instructor/lessons/${lessonId}/upload-resource`,
    formData,
    {
      headers: {
        "Content-Type": "multipart/form-data",
      },
    }
  );
