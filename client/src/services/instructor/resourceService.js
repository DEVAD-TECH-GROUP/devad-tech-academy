
import api from "../../api/Api";

// ============================================================
// INSTRUCTOR RESOURCE LIBRARY
// ============================================================

// Get all resources uploaded by the instructor
export const getResourceLibrary = (params = {}) =>
  api.get("/instructor/resource-library", { params });

// Upload a standalone resource to the library
export const uploadResource = (formData) =>
  api.post("/instructor/resource-library/upload", formData);

// Delete a resource from the library
export const deleteLibraryResource = (resourceId) =>
  api.delete(`/instructor/resource-library/${resourceId}`);


// ============================================================
// LESSON RESOURCES
// ============================================================

// Get resources attached to a lesson
export const getResources = (lessonId) =>
  api.get(`/instructor/resources/${lessonId}`);

// Add an existing resource record to a lesson
export const addResource = (payload) =>
  api.post("/instructor/resources", payload);

// Delete a lesson resource
export const deleteResource = (resourceId) =>
  api.delete(`/instructor/resources/${resourceId}`);
