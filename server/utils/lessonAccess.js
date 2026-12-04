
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

const sameId = (first, second) => {
  const firstId = first?._id || first;
  const secondId = second?._id || second;

  return (
    firstId != null &&
    secondId != null &&
    firstId.toString() === secondId.toString()
  );
};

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
// FIND MODULE IN ENROLLMENT CURRICULUM SNAPSHOT
// ============================================================

const getSnapshotModule = (enrollment, moduleId) => {
  const modules =
    enrollment?.curriculumSnapshot?.modules || [];

  return modules.find((item) =>
    sameId(item?.module, moduleId)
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
  // Find and validate lesson
  // ----------------------------------------------------------

  const lesson = await Lesson.findById(lessonId);

  if (!lesson) {
    return deny(404, "Lesson not found");
  }

  if (!lesson.isPublished) {
    return deny(403, "This lesson is not published");
  }

  // ----------------------------------------------------------
  // Find and validate module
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
  // Find and validate course
  // ----------------------------------------------------------

  const course = await Course.findById(lesson.course);

  if (!course) {
    return deny(404, "Course not found");
  }

  if (course.status !== "published") {
    return deny(403, "This course is not available");
  }

  // ----------------------------------------------------------
  // Check course download permission
  // ----------------------------------------------------------

  if (
    requireDownload &&
    course.settings?.allowDownloads !== true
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
  // enrollment. It never grants resource downloads.
  if (lesson.isFreePreview) {
    if (requireDownload) {
      return deny(
        403,
        "Preview lessons do not grant resource downloads"
      );
    }

    return allow({
      lesson,
      module,
      course,
      enrollment: null,
      isPreview: true,
      hasFullAccess: false,
      accessStage: null,
      unlockedStages: 0,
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
  // Enrollment status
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
  // Revoked access
  // ----------------------------------------------------------

  if (enrollment.courseAccess?.accessRevoked === true) {
    return deny(
      403,
      "Your course access has been revoked"
    );
  }

  // ----------------------------------------------------------
  // Refunded enrollment
  // ----------------------------------------------------------

  if (
    enrollment.paymentStatus === "refunded" ||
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

  // Free courses do not require a successful payment.
  if (enrollment.paymentMode === "free") {
    return allow({
      lesson,
      module,
      course,
      enrollment,
      isPreview: false,
      hasFullAccess: true,
      accessStage: null,
      unlockedStages: 0,
    });
  }

  // ----------------------------------------------------------
  // Validate payment configuration
  // ----------------------------------------------------------

  const paymentMode = enrollment.paymentMode;
  const paymentStatus = enrollment.paymentStatus;

  if (
    !["full", "installments"].includes(paymentMode)
  ) {
    return deny(
      403,
      "Your enrollment does not have a valid payment configuration"
    );
  }

  if (
    !["partially_paid", "paid"].includes(paymentStatus)
  ) {
    return deny(
      403,
      "A valid course payment is required"
    );
  }

  // ----------------------------------------------------------
  // Fully paid enrollment
  // ----------------------------------------------------------

  // A full-payment enrollment only receives full access after
  // its payment status is confirmed as paid.
  if (
    paymentMode === "full" &&
    paymentStatus === "paid"
  ) {
    return allow({
      lesson,
      module,
      course,
      enrollment,
      isPreview: false,
      hasFullAccess: true,
      accessStage: null,
      unlockedStages: 0,
    });
  }

  // A completed installment plan also receives full access.
  if (
    paymentMode === "installments" &&
    paymentStatus === "paid"
  ) {
    return allow({
      lesson,
      module,
      course,
      enrollment,
      isPreview: false,
      hasFullAccess: true,
      accessStage: null,
      unlockedStages: 0,
    });
  }

  // ----------------------------------------------------------
  // Installment access
  // ----------------------------------------------------------

  if (paymentMode !== "installments") {
    return deny(
      403,
      "Your course payment has not been completed"
    );
  }

  // Do not trust hasFullAccess by itself for an unpaid or
  // partially paid enrollment. Full access requires paid status.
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

  // ----------------------------------------------------------
  // Use the enrollment curriculum snapshot
  // ----------------------------------------------------------

  // This preserves the student's original curriculum agreement
  // even if the instructor later changes the live module.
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
  // Installment access granted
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

// ============================================================
// CHECK STUDENT RESOURCE ACCESS
// ============================================================

export const checkStudentResourceAccess = async ({
  studentId,
  resourceId,
  requireDownload = false,
}) => {
  // ----------------------------------------------------------
  // Validate IDs
  // ----------------------------------------------------------

  if (
    !isValidObjectId(studentId) ||
    !isValidObjectId(resourceId)
  ) {
    return deny(400, "Invalid student or resource ID");
  }

  // ----------------------------------------------------------
  // Find resource
  // ----------------------------------------------------------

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

  // ----------------------------------------------------------
  // Validate lesson access
  // ----------------------------------------------------------

  // Viewing a resource does not require download permission.
  // The optional requireDownload flag is retained for
  // compatibility with any existing download-only callers.
  const access = await checkStudentLessonAccess({
    studentId,
    lessonId: resource.lesson,
    requireDownload,
  });

  if (!access.allowed) {
    return access;
  }

  // ----------------------------------------------------------
  // Prevent preview resource access
  // ----------------------------------------------------------

  // Free previews may expose lesson content, but do not grant
  // access to attached resources.
  if (access.isPreview) {
    return deny(
      403,
      "Preview lessons do not grant access to attached resources"
    );
  }

  // ----------------------------------------------------------
  // Validate resource-course relationship
  // ----------------------------------------------------------

  if (!sameId(resource.course, access.course._id)) {
    return deny(
      403,
      "Resource and lesson course do not match"
    );
  }

  // ----------------------------------------------------------
  // Access granted
  // ----------------------------------------------------------

  return allow({
    ...access,
    resource,
  });
};
