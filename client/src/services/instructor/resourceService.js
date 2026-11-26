
import api from "../../api/Api";

// ============================================================
// LESSON RESOURCES
// ============================================================

// Get resources attached to a lesson
export const getResources = (lessonId) =>
  api.get(`/instructor/resources/${lessonId}`);

// Add a resource record
export const addResource = (payload) =>
  api.post("/instructor/resources", payload);

// Delete a resource
export const deleteResource = (resourceId) =>
  api.delete(`/instructor/resources/${resourceId}`);
