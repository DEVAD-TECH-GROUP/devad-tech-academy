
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

  if (!installmentsEnabled && stage !== 1) {
    return {
      valid: false,
      message: "Non-installment courses can only use access stage 1",
    };
  }

  if (installmentsEnabled) {
    const installmentCount = Number(course.installments?.count);

    if (
      !Number.isInteger(installmentCount) ||
      installmentCount < 1
    ) {
      return {
        valid: false,
        message: "Course installment configuration is invalid",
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
        : "",
    order: parsedOrder,
    accessStage: stageValidation.value,
    isPublished: isPublished ?? false,
  });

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

  if (title !== undefined) {
    if (typeof title !== "string" || !title.trim()) {
      return sendResponse(
        res,
        400,
        "Module title cannot be empty"
      );
    }

    module.title = title.trim();
  }

  if (description !== undefined) {
    module.description =
      typeof description === "string"
        ? description.trim()
        : "";
  }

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

  if (isPublished !== undefined) {
    if (typeof isPublished !== "boolean") {
      return sendResponse(
        res,
        400,
        "isPublished must be a boolean"
      );
    }

    module.isPublished = isPublished;
  }

  await module.save();

  return sendResponse(
    res,
    200,
    "Module updated successfully",
    module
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

  // Do not destroy course content after students have enrolled.
  // Their learning records and installment-stage snapshots
  // must remain consistent.
  const hasEnrollments = await Enrollment.exists({
    course: courseId,
  });

  if (hasEnrollments) {
    return sendResponse(
      res,
      409,
      "This module cannot be deleted because students are already enrolled. Archive or unpublish it instead."
    );
  }

  const lessons = await Lesson.find({
    course: courseId,
    module: module._id,
  }).select("_id");

  if (lessons.length > 0) {
    return sendResponse(
      res,
      409,
      "This module contains lessons. Remove its lessons and associated resources through the appropriate deletion workflow first."
    );
  }

  await Module.deleteOne({
    _id: module._id,
  });

  await Course.findByIdAndUpdate(courseId, {
    $inc: {
      totalModules: -1,
    },
  });

  await Course.findByIdAndUpdate(courseId, [
    {
      $set: {
        totalModules: {
          $max: ["$totalModules", 0],
        },
      },
    },
  ]);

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

  const existingModules = await Module.find({
    course: courseId,
    _id: {
      $in: moduleIds,
    },
  }).select("_id");

  if (existingModules.length !== modules.length) {
    return sendResponse(
      res,
      400,
      "One or more modules do not belong to this course"
    );
  }

  const bulkOperations = [];

  for (let index = 0; index < modules.length; index += 1) {
    const item = modules[index];

    const newOrder =
      item.order !== undefined
        ? Number(item.order)
        : index;

    if (!Number.isInteger(newOrder) || newOrder < 0) {
      return sendResponse(
        res,
        400,
        "Module order must be a non-negative integer"
      );
    }

    bulkOperations.push({
      updateOne: {
        filter: {
          _id: item._id,
          course: courseId,
        },
        update: {
          $set: {
            order: newOrder,
          },
        },
      },
    });
  }

  await Module.bulkWrite(bulkOperations);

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
