import Joi from "joi";

// ------------------------------------------------------------
// SHARED NESTED SCHEMAS
// ------------------------------------------------------------
const settingsSchema = Joi.object({
  enrollmentType: Joi.string().valid("open", "invite").default("open"),
  hasCertificate: Joi.boolean().default(true),
  hasDiscussion: Joi.boolean().default(true),
  dripContent: Joi.boolean().default(false),
  allowDownloads: Joi.boolean().default(true),
});

// Update schema deliberately has no defaults.
// A partial update must not reset other existing installment settings.
const installmentsUpdateSchema = Joi.object({
  enabled: Joi.boolean(),
  count: Joi.number().integer().min(0),
  interval: Joi.string().valid("weekly", "monthly"),
}).min(1);

const installmentsCreateSchema = Joi.object({
  enabled: Joi.boolean().default(false),
  count: Joi.number().integer().min(0).default(0),
  interval: Joi.string().valid("weekly", "monthly").default("monthly"),
}).default({});

const settingsUpdateSchema = Joi.object({
  enrollmentType: Joi.string().valid("open", "invite"),
  hasCertificate: Joi.boolean(),
  hasDiscussion: Joi.boolean(),
  dripContent: Joi.boolean(),
  allowDownloads: Joi.boolean(),
}).min(1);

const liveClassesCreateSchema = Joi.object({
  enabled: Joi.boolean().default(false),
  frequency: Joi.string()
    .valid("once", "weekly", "twice-weekly", "three-times-weekly", "custom")
    .default("weekly"),
  duration: Joi.number().integer().min(15).default(60),
  platform: Joi.string()
    .valid("devad-live", "google-meet", "zoom", "microsoft-teams", "other")
    .default("devad-live"),
  description: Joi.string().max(500).allow("", null).default(null),
}).default({});

const liveClassesUpdateSchema = Joi.object({
  enabled: Joi.boolean(),
  frequency: Joi.string().valid(
    "once",
    "weekly",
    "twice-weekly",
    "three-times-weekly",
    "custom"
  ),
  duration: Joi.number().integer().min(15),
  platform: Joi.string().valid(
    "devad-live",
    "google-meet",
    "zoom",
    "microsoft-teams",
    "other"
  ),
  description: Joi.string().max(500).allow("", null),
}).min(1);

const thumbnailSchema = Joi.string().hex().length(24).allow(null);

// ------------------------------------------------------------
// PRICING VALIDATION
// Prices are NGN (naira), not kobo.
// A null discount expiry means the discount has no scheduled expiry.
// ------------------------------------------------------------
const pricingSchema = Joi.object({
  price: Joi.number().min(0).required(),
  isFree: Joi.boolean().required(),
  discountPrice: Joi.number().min(0).allow(null).default(null),
  discountExpiry: Joi.date().allow(null).default(null),
  installments: Joi.object({
    enabled: Joi.boolean().required(),
    count: Joi.number().integer().min(0).required(),
    interval: Joi.string().valid("weekly", "monthly").required(),
  }).required(),
}).custom((value, helpers) => {
  const {
    price,
    isFree,
    discountPrice,
    discountExpiry,
    installments,
  } = value;

  if (isFree) {
    if (price !== 0) {
      return helpers.message({
        "any.invalid": "A free course must have a price of zero.",
      });
    }

    if (discountPrice !== null) {
      return helpers.message({
        "any.invalid": "A free course cannot have a discount price.",
      });
    }

    if (discountExpiry !== null) {
      return helpers.message({
        "any.invalid": "A free course cannot have a discount expiry.",
      });
    }

    if (installments.enabled || installments.count !== 0) {
      return helpers.message({
        "any.invalid": "A free course cannot have an installment plan.",
      });
    }

    return value;
  }

  if (price <= 0) {
    return helpers.message({
      "any.invalid": "A paid course must have a price greater than zero.",
    });
  }

  if (discountPrice !== null) {
    if (discountPrice <= 0 || discountPrice >= price) {
      return helpers.message({
        "any.invalid":
          "Discount price must be greater than zero and less than the original price.",
      });
    }
  } else if (discountExpiry !== null) {
    return helpers.message({
      "any.invalid":
        "A discount expiry cannot be set without a discount price.",
    });
  }

  if (installments.enabled) {
    if (installments.count < 2) {
      return helpers.message({
        "any.invalid": "An installment plan must have at least two payments.",
      });
    }
  } else if (installments.count !== 0) {
    return helpers.message({
      "any.invalid":
        "Installment count must be zero when installments are disabled.",
    });
  }

  return value;
});

export const validateCoursePricing = (data) =>
  pricingSchema.validate(data, {
    abortEarly: false,
    convert: true,
  });

// ------------------------------------------------------------
// CREATE COURSE
// ------------------------------------------------------------
const createCourseSchema = Joi.object({
  title: Joi.string().min(5).max(100).required(),
  subtitle: Joi.string().max(200).allow("", null).optional(),
  shortDescription: Joi.string().max(200).allow("", null).optional(),
  description: Joi.string().min(20).max(5000).required(),
  thumbnail: thumbnailSchema.default(null),
  category: Joi.string().hex().length(24).required(),
  level: Joi.string().valid("beginner", "intermediate", "advanced", "beginner-intermediate", "beginner-advanced").default("beginner"),
  language: Joi.string().default("English"),
  tags: Joi.array().items(Joi.string().trim()).default([]),
  technologies: Joi.array().items(Joi.string().trim()).default([]),
  prerequisites: Joi.array().items(Joi.string().trim()).default([]),
  learningOutcomes: Joi.array().items(Joi.string().trim()).min(1).required(),
  price: Joi.number().min(0).default(0),
  isFree: Joi.boolean().default(false),
  discountPrice: Joi.number().min(0).allow(null).default(null),
  discountExpiry: Joi.date().allow(null).default(null),
  installments: installmentsCreateSchema,
  settings: settingsSchema.default({}),
  liveClasses: liveClassesCreateSchema,
});

export const createCourseValidator = (data) => {
  const result = createCourseSchema.validate(data, {
    abortEarly: false,
    stripUnknown: true,
    convert: true,
  });

  if (result.error) return result;

  const pricingResult = validateCoursePricing({
    price: result.value.price,
    isFree: result.value.isFree,
    discountPrice: result.value.discountPrice,
    discountExpiry: result.value.discountExpiry,
    installments: result.value.installments,
  });

  if (pricingResult.error) return pricingResult;

  return {
    value: {
      ...result.value,
      ...pricingResult.value,
    },
  };
};

// ------------------------------------------------------------
// UPDATE COURSE
// ------------------------------------------------------------
const updateCourseSchema = Joi.object({
  title: Joi.string().min(5).max(100).optional(),
  subtitle: Joi.string().max(200).allow("", null).optional(),
  shortDescription: Joi.string().max(200).allow("", null).optional(),
  description: Joi.string().min(20).max(5000).optional(),
  thumbnail: thumbnailSchema.optional(),
  category: Joi.string().hex().length(24).optional(),
  level: Joi.string().valid("beginner", "intermediate", "advanced").optional(),
  language: Joi.string().optional(),
  tags: Joi.array().items(Joi.string().trim()).optional(),
  technologies: Joi.array().items(Joi.string().trim()).optional(),
  prerequisites: Joi.array().items(Joi.string().trim()).optional(),
  learningOutcomes: Joi.array().items(Joi.string().trim()).min(1).optional(),
  price: Joi.number().min(0).optional(),
  isFree: Joi.boolean().optional(),
  discountPrice: Joi.number().min(0).allow(null).optional(),
  discountExpiry: Joi.date().allow(null).optional(),
  installments: installmentsUpdateSchema.optional(),
  settings: settingsUpdateSchema.optional(),
  liveClasses: liveClassesUpdateSchema.optional(),
}).min(1);

export const updateCourseValidator = (data) =>
  updateCourseSchema.validate(data, {
    abortEarly: false,
    stripUnknown: true,
    convert: true,
  });
