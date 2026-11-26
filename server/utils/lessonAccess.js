
import mongoose from "mongoose";

import Lesson from "../models/course/Lesson.js";
import Module from "../models/course/Module.js";
import Course from "../models/course/Course.js";
import Enrollment from "../models/learning/Enrollment.js";
import Resource from "../models/course/Resource.js";

// ============================================================
// HELPERS
// ============================================================

const isValidObjectId = (id) =>
  mongoose.Types.ObjectId.isValid(id);

const sameId = (first, second) =>
  first?.toString() === second?.toString();

const deny = (statusCode, message) => ({
  allowed: false,
  statusCode,
  message,
});

const allow = (data = {}) => ({
  allowed: true,
  statusCode: 200,
  message: "Access granted",
  ...data,
});

// ============================================================
// FIND MODULE ACCESS STAGE FROM ENROLLMENT SNAPSHOT
// ============================================================

const getSnapshotModule = (enrollment, moduleId) => {
  const modules =
    enrollment?.curriculumSnapshot?.modules || [];

  return modules.find((item) =>
    sameId(item.module, moduleId)
  );
};

// ============================================================
// CHECK STUDENT LESSON ACCESS
// ============================================================

export const checkStudentLessonAccess = async ({
  studentId,
  lessonId,
  requireDownload = false,
}) => {
  // ----------------------------------------------------------
  // Validate IDs
  // ----------------------------------------------------------

  if (
    !isValidObjectId(studentId) ||
    !isValidObjectId(lessonId)
  ) {
    return deny(400, "Invalid student or lesson ID");
  }

  // ----------------------------------------------------------
  // Find lesson
  // ----------------------------------------------------------

  const lesson = await Lesson.findById(lessonId);

  if (!lesson) {
    return deny(404, "Lesson not found");
  }

  if (!lesson.isPublished) {
    return deny(403, "This lesson is not published");
  }

  // ----------------------------------------------------------
  // Find module
  // ----------------------------------------------------------

  const module = await Module.findById(lesson.module);

  if (!module) {
    return deny(404, "Lesson module not found");
  }

  if (!sameId(module.course, lesson.course)) {
    return deny(403, "Lesson and module do not match");
  }

  if (!module.isPublished) {
    return deny(403, "This module is not published");
  }

  // ----------------------------------------------------------
  // Find course
  // ----------------------------------------------------------

  const course = await Course.findById(lesson.course);

  if (!course) {
    return deny(404, "Course not found");
  }

  if (course.status !== "published") {
    return deny(403, "This course is not available");
  }

  // ----------------------------------------------------------
  // Check download permission
  // ----------------------------------------------------------

  if (
    requireDownload &&
    course.settings?.allowDownloads === false
  ) {
    return deny(
      403,
      "Downloads are disabled for this course"
    );
  }

  // ----------------------------------------------------------
  // Free preview
  // ----------------------------------------------------------

  // A published free-preview lesson can be viewed without
  // enrollment. This does not grant access to paid resources.
  if (lesson.isFreePreview) {
    return allow({
      lesson,
      module,
      course,
      enrollment: null,
      isPreview: true,
      hasFullAccess: false,
      accessStage: null,
    });
  }

  // ----------------------------------------------------------
  // Find enrollment
  // ----------------------------------------------------------

  const enrollment = await Enrollment.findOne({
    student: studentId,
    course: course._id,
  });

  if (!enrollment) {
    return deny(
      403,
      "You must enroll in this course to access this lesson"
    );
  }

  // ----------------------------------------------------------
  // Check enrollment status
  // ----------------------------------------------------------

  if (
    !["active", "completed"].includes(enrollment.status)
  ) {
    return deny(
      403,
      "Your enrollment is not active"
    );
  }

  // ----------------------------------------------------------
  // Check revoked access
  // ----------------------------------------------------------

  if (enrollment.courseAccess?.accessRevoked === true) {
    return deny(
      403,
      "Your course access has been revoked"
    );
  }

  // ----------------------------------------------------------
  // Check payment status
  // ----------------------------------------------------------

  if (
    ["unpaid", "refunded"].includes(
      enrollment.paymentStatus
    )
  ) {
    return deny(
      403,
      "A valid course payment is required"
    );
  }

  if (
    enrollment.refundStatus === "refunded"
  ) {
    return deny(
      403,
      "Access is unavailable because this enrollment has been refunded"
    );
  }

  // ----------------------------------------------------------
  // Free enrollment
  // ----------------------------------------------------------

  if (enrollment.paymentMode === "free") {
    return allow({
      lesson,
      module,
      course,
      enrollment,
      isPreview: false,
      hasFullAccess: true,
      accessStage: null,
    });
  }

  // ----------------------------------------------------------
  // Full course access
  // ----------------------------------------------------------

  if (
    enrollment.paymentMode === "full" ||
    enrollment.courseAccess?.hasFullAccess === true ||
    enrollment.paymentStatus === "paid"
  ) {
    return allow({
      lesson,
      module,
      course,
      enrollment,
      isPreview: false,
      hasFullAccess: true,
      accessStage: null,
    });
  }

  // ----------------------------------------------------------
  // Installment access
  // ----------------------------------------------------------

  if (enrollment.paymentMode !== "installments") {
    return deny(
      403,
      "Your enrollment does not have a valid payment configuration"
    );
  }

  const unlockedStages = Number(
    enrollment.courseAccess?.unlockedStages || 0
  );

  if (
    !Number.isInteger(unlockedStages) ||
    unlockedStages < 1
  ) {
    return deny(
      403,
      "No course access stage has been unlocked yet"
    );
  }

  // Always use the enrollment's curriculum snapshot.
  const snapshotModule = getSnapshotModule(
    enrollment,
    module._id
  );

  if (!snapshotModule) {
    return deny(
      403,
      "This module is not included in your enrollment curriculum"
    );
  }

  const requiredStage = Number(
    snapshotModule.accessStage
  );

  if (
    !Number.isInteger(requiredStage) ||
    requiredStage < 1
  ) {
    return deny(
      403,
      "The module has an invalid access configuration"
    );
  }

  if (requiredStage > unlockedStages) {
    return deny(
      403,
      `This lesson requires access stage ${requiredStage}. Your current unlocked stage is ${unlockedStages}.`
    );
  }

  // ----------------------------------------------------------
  // Access granted
  // ----------------------------------------------------------

  return allow({
    lesson,
    module,
    course,
    enrollment,
    isPreview: false,
    hasFullAccess: false,
    accessStage: requiredStage,
    unlockedStages,
  });
};

// ============================================================
// CHECK STUDENT RESOURCE ACCESS
// ============================================================

export const checkStudentResourceAccess = async ({
  studentId,
  resourceId,
}) => {
  if (
    !isValidObjectId(studentId) ||
    !isValidObjectId(resourceId)
  ) {
    return deny(400, "Invalid student or resource ID");
  }

  const resource = await Resource.findById(resourceId);

  if (!resource) {
    return deny(404, "Resource not found");
  }

  if (!resource.lesson) {
    return deny(
      403,
      "This resource is not attached to a lesson"
    );
  }

  const access = await checkStudentLessonAccess({
    studentId,
    lessonId: resource.lesson,
    requireDownload: true,
  });

  if (!access.allowed) {
    return access;
  }

if (access.isPreview) {
  return deny(403, "Preview lessons do not grant resource downloads");
}

  if (!sameId(resource.course, access.course._id)) {
    return deny(
      403,
      "Resource and lesson course do not match"
    );
  }

  return allow({
    ...access,
    resource,
  });
};
