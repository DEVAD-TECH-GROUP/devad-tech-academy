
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

// All routes require an authenticated student.
router.use(authenticate, isStudent);

// ============================================================
// COURSE CURRICULUM
// ============================================================

// Retrieve the enrolled student's accessible course curriculum.
router.get("/:courseId/curriculum", getCurriculum);

// ============================================================
// LESSON ROUTES
// ============================================================

// Retrieve an individual lesson.
router.get("/:id", getLesson);

// Mark a lesson as completed.
router.post("/:id/complete", completeLesson);

// Update lesson watch/progress information.
router.post("/:id/progress", updateProgress);

// ============================================================
// PROTECTED MEDIA ROUTES
// ============================================================

// Generate an authorized temporary video URL.
router.get("/:id/video", getLessonVideo);

// Generate an authorized temporary resource download URL.
router.get("/resources/:id/download", downloadResource);

export default router;
