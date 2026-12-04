
import mongoose from "mongoose";

import Module from "../../models/course/Module.js";
import Course from "../../models/course/Course.js";
import Lesson from "../../models/course/Lesson.js";
import Enrollment from "../../models/learning/Enrollment.js";

import sendResponse from "../../utils/sendResponse.js";
import asyncHandler from "../../middlewares/error/asyncHandler.js";

// ============================================================
// VALIDATE MODULE ACCESS STAGE
// ============================================================

const validateAccessStage = (course, value) => {
  const stage = Number(value);

  if (!Number.isInteger(stage) || stage < 1) {
    return {
      valid: false,
      message: "Access stage must be a positive whole number",
    };
  }

  const installmentsEnabled = course.installments?.enabled === true;

  // Courses without installments only use Stage 1.
  if (!installmentsEnabled && stage !== 1) {
    return {
      valid: false,
      message: "Non-installment courses can only use access stage 1",
    };
  }

  // Installment courses must have at least two installments.
  if (installmentsEnabled) {
    const installmentCount = Number(course.installments?.count);

    if (
      !Number.isInteger(installmentCount) ||
      installmentCount < 2
    ) {
      return {
        valid: false,
        message: "Course must have at least two installments",
      };
    }

    if (stage > installmentCount) {
      return {
        valid: false,
        message: `Access stage cannot exceed ${installmentCount} installments`,
      };
    }
  }

  return {
    valid: true,
    value: stage,
  };
};

// ============================================================
// GET ALL MODULES FOR A COURSE
// ============================================================

export const getModules = asyncHandler(async (req, res) => {
  const { courseId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(courseId)) {
    return sendResponse(res, 400, "Invalid course ID");
  }

  const course = await Course.findOne({
    _id: courseId,
    instructor: req.user._id,
  });

  if (!course) {
    return sendResponse(res, 404, "Course not found");
  }

  const modules = await Module.find({
    course: courseId,
  }).sort({
    order: 1,
    createdAt: 1,
  });

  return sendResponse(
    res,
    200,
    "Modules retrieved successfully",
    modules
  );
});

// ============================================================
// CREATE MODULE
// ============================================================

export const createModule = asyncHandler(async (req, res) => {
  const { courseId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(courseId)) {
    return sendResponse(res, 400, "Invalid course ID");
  }

  const course = await Course.findOne({
    _id: courseId,
    instructor: req.user._id,
  });

  if (!course) {
    return sendResponse(res, 404, "Course not found");
  }

  const {
    title,
    description,
    order,
    isPublished,
    accessStage = 1,
  } = req.body;

  if (typeof title !== "string" || !title.trim()) {
    return sendResponse(res, 400, "Module title is required");
  }

  if (title.trim().length > 100) {
    return sendResponse(
      res,
      400,
      "Module title cannot exceed 100 characters"
    );
  }

  if (
    description !== undefined &&
    description !== null &&
    typeof description !== "string"
  ) {
    return sendResponse(
      res,
      400,
      "Module description must be a string"
    );
  }

  if (
    typeof description === "string" &&
    description.trim().length > 500
  ) {
    return sendResponse(
      res,
      400,
      "Module description cannot exceed 500 characters"
    );
  }

  const stageValidation = validateAccessStage(course, accessStage);

  if (!stageValidation.valid) {
    return sendResponse(res, 400, stageValidation.message);
  }

  let parsedOrder;

  if (order !== undefined && order !== null) {
    parsedOrder = Number(order);

    if (!Number.isInteger(parsedOrder) || parsedOrder < 0) {
      return sendResponse(
        res,
        400,
        "Module order must be a non-negative integer"
      );
    }
  } else {
    parsedOrder = await Module.countDocuments({
      course: courseId,
    });
  }

  if (
    isPublished !== undefined &&
    typeof isPublished !== "boolean"
  ) {
    return sendResponse(
      res,
      400,
      "isPublished must be a boolean"
    );
  }

  const module = await Module.create({
    course: courseId,
    title: title.trim(),
    description:
      typeof description === "string"
        ? description.trim()
        : null,
    order: parsedOrder,
    accessStage: stageValidation.value,
    isPublished: isPublished ?? false,
  });

  // Keep course module statistics synchronized.
  await Course.findByIdAndUpdate(courseId, {
    $inc: {
      totalModules: 1,
    },
  });

  return sendResponse(
    res,
    201,
    "Module created successfully",
    module
  );
});

// ============================================================
// GET SINGLE MODULE
// ============================================================

export const getModule = asyncHandler(async (req, res) => {
  const { courseId, id } = req.params;

  if (
    !mongoose.Types.ObjectId.isValid(courseId) ||
    !mongoose.Types.ObjectId.isValid(id)
  ) {
    return sendResponse(res, 400, "Invalid course or module ID");
  }

  const course = await Course.findOne({
    _id: courseId,
    instructor: req.user._id,
  });

  if (!course) {
    return sendResponse(res, 404, "Course not found");
  }

  const module = await Module.findOne({
    _id: id,
    course: courseId,
  });

  if (!module) {
    return sendResponse(res, 404, "Module not found");
  }

  const lessons = await Lesson.find({
    course: courseId,
    module: module._id,
  }).sort({
    order: 1,
    createdAt: 1,
  });

  return sendResponse(
    res,
    200,
    "Module retrieved successfully",
    {
      module,
      lessons,
    }
  );
});

// ============================================================
// UPDATE MODULE
// ============================================================

export const updateModule = asyncHandler(async (req, res) => {
  const { courseId, id } = req.params;

  if (
    !mongoose.Types.ObjectId.isValid(courseId) ||
    !mongoose.Types.ObjectId.isValid(id)
  ) {
    return sendResponse(res, 400, "Invalid course or module ID");
  }

  const course = await Course.findOne({
    _id: courseId,
    instructor: req.user._id,
  });

  if (!course) {
    return sendResponse(res, 404, "Course not found");
  }

  const module = await Module.findOne({
    _id: id,
    course: courseId,
  });

  if (!module) {
    return sendResponse(res, 404, "Module not found");
  }

  const {
    title,
    description,
    order,
    isPublished,
    accessStage,
  } = req.body;

  // ============================================================
  // UPDATE TITLE
  // ============================================================

  if (title !== undefined) {
    if (
      typeof title !== "string" ||
      !title.trim() ||
      title.trim().length > 100
    ) {
      return sendResponse(
        res,
        400,
        "Module title must contain 1–100 characters"
      );
    }

    module.title = title.trim();
  }

  // ============================================================
  // UPDATE DESCRIPTION
  // ============================================================

  if (description !== undefined) {
    if (
      description !== null &&
      typeof description !== "string"
    ) {
      return sendResponse(
        res,
        400,
        "Module description must be a string"
      );
    }

    if (
      typeof description === "string" &&
      description.trim().length > 500
    ) {
      return sendResponse(
        res,
        400,
        "Module description cannot exceed 500 characters"
      );
    }

    module.description =
      typeof description === "string"
        ? description.trim()
        : null;
  }

  // ============================================================
  // UPDATE ORDER
  // ============================================================

  if (order !== undefined) {
    const parsedOrder = Number(order);

    if (!Number.isInteger(parsedOrder) || parsedOrder < 0) {
      return sendResponse(
        res,
        400,
        "Module order must be a non-negative integer"
      );
    }

    module.order = parsedOrder;
  }

  // ============================================================
  // UPDATE ACCESS STAGE
  // ============================================================

  if (accessStage !== undefined) {
    const stageValidation = validateAccessStage(
      course,
      accessStage
    );

    if (!stageValidation.valid) {
      return sendResponse(res, 400, stageValidation.message);
    }

    module.accessStage = stageValidation.value;
  }

  // ============================================================
  // VALIDATE PUBLICATION STATUS
  // ============================================================

  if (isPublished !== undefined) {
    if (typeof isPublished !== "boolean") {
      return sendResponse(
        res,
        400,
        "isPublished must be a boolean"
      );
    }

    if (isPublished && course.status !== "published") {
      return sendResponse(
        res,
        409,
        "Publish the course before publishing its modules"
      );
    }

    module.isPublished = isPublished;
  }

  // ============================================================
  // SAVE MODULE AND SYNCHRONIZE LESSONS
  // ============================================================

  const session = await mongoose.startSession();

  try {
    await session.withTransaction(async () => {
      await module.save({ session });

      if (isPublished !== undefined) {
        await Lesson.updateMany(
          {
            course: course._id,
            module: module._id,
          },
          {
            $set: {
              isPublished,
            },
          },
          { session }
        );
      }
    });
  } finally {
    await session.endSession();
  }

  // ============================================================
  // RETURN UPDATED MODULE
  // ============================================================

  const updatedModule = await Module.findOne({
    _id: module._id,
    course: course._id,
  });

  return sendResponse(
    res,
    200,
    isPublished === true
      ? "Module and its lessons published successfully"
      : isPublished === false
        ? "Module and its lessons unpublished successfully"
        : "Module updated successfully",
    updatedModule
  );
});

// ============================================================
// DELETE MODULE
// ============================================================

export const deleteModule = asyncHandler(async (req, res) => {
  const { courseId, id } = req.params;

  if (
    !mongoose.Types.ObjectId.isValid(courseId) ||
    !mongoose.Types.ObjectId.isValid(id)
  ) {
    return sendResponse(res, 400, "Invalid course or module ID");
  }

  const course = await Course.findOne({
    _id: courseId,
    instructor: req.user._id,
  });

  if (!course) {
    return sendResponse(res, 404, "Course not found");
  }

  const module = await Module.findOne({
    _id: id,
    course: courseId,
  });

  if (!module) {
    return sendResponse(res, 404, "Module not found");
  }

  // Protect existing student enrollment records.
  const hasEnrollments = await Enrollment.exists({
    course: courseId,
  });

  if (hasEnrollments) {
    return sendResponse(
      res,
      409,
      "This module cannot be deleted because students are already enrolled. Unpublish or archive it instead."
    );
  }

  // Do not delete a module containing lessons.
  // Lessons and their resources must be removed through
  // the appropriate content deletion workflow first.
  const hasLessons = await Lesson.exists({
    course: courseId,
    module: module._id,
  });

  if (hasLessons) {
    return sendResponse(
      res,
      409,
      "This module contains lessons. Remove its lessons and associated resources through the appropriate deletion workflow first."
    );
  }

  await Module.deleteOne({
    _id: module._id,
    course: courseId,
  });

  // Decrement safely without allowing negative totals.
  await Course.updateOne(
    {
      _id: courseId,
      totalModules: {
        $gt: 0,
      },
    },
    {
      $inc: {
        totalModules: -1,
      },
    }
  );

  return sendResponse(
    res,
    200,
    "Module deleted successfully"
  );
});

// ============================================================
// REORDER MODULES
// ============================================================

export const reorderModules = asyncHandler(async (req, res) => {
  const { courseId } = req.params;
  const { modules } = req.body;

  if (!mongoose.Types.ObjectId.isValid(courseId)) {
    return sendResponse(res, 400, "Invalid course ID");
  }

  if (!Array.isArray(modules) || modules.length === 0) {
    return sendResponse(
      res,
      400,
      "At least one module must be provided"
    );
  }

  const course = await Course.findOne({
    _id: courseId,
    instructor: req.user._id,
  });

  if (!course) {
    return sendResponse(res, 404, "Course not found");
  }

  // Validate module IDs.
  const moduleIds = modules.map((item) => item?._id);

  const validIds = moduleIds.every((id) =>
    mongoose.Types.ObjectId.isValid(id)
  );

  if (!validIds) {
    return sendResponse(
      res,
      400,
      "One or more module IDs are invalid"
    );
  }

  // Reject duplicate IDs.
  const uniqueIds = new Set(moduleIds.map(String));

  if (uniqueIds.size !== moduleIds.length) {
    return sendResponse(
      res,
      400,
      "Duplicate module IDs are not allowed"
    );
  }

  // Every module belonging to the course must be included.
  const existingModules = await Module.find({
    course: courseId,
  }).select("_id");

  if (existingModules.length !== modules.length) {
    return sendResponse(
      res,
      400,
      "You must provide every module belonging to this course"
    );
  }

  const existingIds = new Set(
    existingModules.map((item) => String(item._id))
  );

  const submittedIds = new Set(moduleIds.map(String));

  const containsAllModules = [...existingIds].every((id) =>
    submittedIds.has(id)
  );

  if (!containsAllModules) {
    return sendResponse(
      res,
      400,
      "One or more modules do not belong to this course"
    );
  }

  // Validate order and assign unique sequential positions.
  const bulkOperations = [];

  for (let index = 0; index < modules.length; index += 1) {
    const item = modules[index];

    // The submitted array order is authoritative.
    // This avoids duplicate or conflicting order numbers.
    bulkOperations.push({
      updateOne: {
        filter: {
          _id: item._id,
          course: courseId,
        },
        update: {
          $set: {
            order: index,
          },
        },
      },
    });
  }

  if (bulkOperations.length > 0) {
    await Module.bulkWrite(bulkOperations);
  }

  const updatedModules = await Module.find({
    course: courseId,
  }).sort({
    order: 1,
    createdAt: 1,
  });

  return sendResponse(
    res,
    200,
    "Modules reordered successfully",
    updatedModules
  );
});
