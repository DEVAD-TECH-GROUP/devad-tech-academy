
import express from "express";

import {
  getCurriculum,
  getLesson,
  completeLesson,
  updateProgress,
} from "../../controllers/student/lessonController.js";

import {
  getLessonVideo,
  downloadResource,
} from "../../controllers/student/mediaController.js";

import authenticate from "../../middlewares/auth/authenticate.js";
import isStudent from "../../middlewares/auth/isStudent.js";

const router = express.Router();

// ============================================================
// AUTHENTICATION
// ============================================================

// All routes require an authenticated student.
router.use(authenticate, isStudent);

// ============================================================
// COURSE CURRICULUM
// ============================================================

// GET /api/student/lessons/:courseId/curriculum
router.get("/:courseId/curriculum", getCurriculum);

// ============================================================
// PROTECTED MEDIA
// ============================================================

// GET /api/student/lessons/resources/:id/download
router.get("/resources/:id/download", downloadResource);

// GET /api/student/lessons/:id/video
router.get("/:id/video", getLessonVideo);

// ============================================================
// LESSON ROUTES
// ============================================================

// GET /api/student/lessons/:id
router.get("/:id", getLesson);

// POST /api/student/lessons/:id/complete
router.post("/:id/complete", completeLesson);

// POST /api/student/lessons/:id/progress
router.post("/:id/progress", updateProgress);

export default router;
