
import express from "express";

import {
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

router.use(authenticate, isStudent);


// ============================================================
// LESSON ROUTES
// ============================================================

router.get("/:id", getLesson);

router.post("/:id/complete", completeLesson);

router.post("/:id/progress", updateProgress);


// ============================================================
// PROTECTED MEDIA ROUTES
// ============================================================

// Generate a temporary authorized video URL.
router.get("/:id/video", getLessonVideo);

// Generate a temporary authorized resource download URL.
router.get("/resources/:id/download", downloadResource);


export default router;
