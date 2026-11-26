
import api from "../../api/Api";

// ============================================================
// MODULES
// ============================================================

export const getModules = (courseId) =>
  api.get(`/instructor/modules/${courseId}/modules`);

export const getModule = (courseId, moduleId) =>
  api.get(
    `/instructor/modules/${courseId}/modules/${moduleId}`
  );

export const createModule = (courseId, payload) =>
  api.post(
    `/instructor/modules/${courseId}/modules`,
    payload
  );

export const updateModule = (courseId, moduleId, payload) =>
  api.put(
    `/instructor/modules/${courseId}/modules/${moduleId}`,
    payload
  );

export const deleteModule = (courseId, moduleId) =>
  api.delete(
    `/instructor/modules/${courseId}/modules/${moduleId}`
  );

// ============================================================
// MODULE REORDERING
// ============================================================

export const reorderModules = (courseId, modules) =>
  api.put(
    `/instructor/modules/${courseId}/modules/reorder`,
    { modules }
  );
