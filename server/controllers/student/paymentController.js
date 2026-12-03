
import crypto from "node:crypto";
import mongoose from "mongoose";

import Payment from "../../models/payment/Payment.js";
import Coupon from "../../models/payment/Coupon.js";

import Course from "../../models/learning/Course.js";
import Module from "../../models/learning/Module.js";
import Enrollment from "../../models/learning/Enrollment.js";

import Student from "../../models/user/Student.js";
import User from "../../models/user/User.js";

import asyncHandler from "../../middlewares/error/asyncHandler.js";
import sendResponse from "../../utils/sendResponse.js";

import {
  initializePayment,
  verifyPayment,
} from "../../services/payment/paystackService.js";

import { formatNaira } from "../../utils/formatCurrency.js";

import {
  PAYMENT_STATUS,
  PAYMENT_TYPES,
  PAYSTACK,
  EMAIL_SUBJECTS,
} from "../../utils/constants.js";

import sendEmail from "../../services/email/emailService.js";
import paymentReceiptTemplate from "../../templates/email/paymentReceipt.js";

// ============================================================
// HELPERS
// ============================================================

const roundMoney = (amount) =>
  Math.round((Number(amount) + Number.EPSILON) * 100) / 100;

const generatePaymentReference = () =>
  `DEVAD-${Date.now()}-${crypto.randomUUID()
    .replace(/-/g, "")
    .slice(0, 12)
    .toUpperCase()}`;

const generatePaymentInvoiceId = () =>
  `INV-${Date.now()}-${crypto.randomUUID()
    .replace(/-/g, "")
    .slice(0, 8)
    .toUpperCase()}`;

// ------------------------------------------------------------
// EFFECTIVE COURSE PRICE
// ------------------------------------------------------------

const getEffectiveCoursePrice = (course) => {
  const now = new Date();

  const hasActiveDiscount =
    Number(course.discountPrice) > 0 &&
    (
      !course.discountExpiry ||
      new Date(course.discountExpiry) > now
    );

  return roundMoney(
    hasActiveDiscount
      ? course.discountPrice
      : course.price
  );
};

// ------------------------------------------------------------
// INSTALLMENT CALCULATION
// ------------------------------------------------------------

const getInstallmentAmount = (
  totalAmount,
  totalInstallments,
  installmentNumber
) => {
  const regularAmount = roundMoney(
    totalAmount / totalInstallments
  );

  // The final installment absorbs rounding differences.
  if (installmentNumber === totalInstallments) {
    return roundMoney(
      totalAmount -
      regularAmount * (totalInstallments - 1)
    );
  }

  return regularAmount;
};

// ------------------------------------------------------------
// STUDENT ACCOUNT
// ------------------------------------------------------------

const getStudentAccount = async (userId) => {
  const [student, user] = await Promise.all([
    Student.findOne({ user: userId }),
    User.findById(userId).select(
      "firstName lastName email"
    ),
  ]);

  if (!student || !user) {
    return null;
  }

  return { student, user };
};

// ============================================================
// COUPON VALIDATION
// ============================================================

const validateCoupon = async ({
  couponCode,
  course,
  userId,
  coursePrice,
}) => {
  if (!couponCode) {
    return {
      coupon: null,
      discount: 0,
      finalPrice: roundMoney(coursePrice),
    };
  }

  const code = String(couponCode)
    .trim()
    .toUpperCase();

  const coupon = await Coupon.findOne({ code });

  if (!coupon) {
    throw new Error("Invalid coupon code.");
  }

  const now = new Date();

  if (!coupon.isActive) {
    throw new Error("This coupon is no longer active.");
  }

  if (
    new Date(coupon.validFrom) > now ||
    new Date(coupon.validUntil) < now
  ) {
    throw new Error(
      "This coupon is outside its validity period."
    );
  }

  if (
    !["all", "course"].includes(coupon.applicableTo)
  ) {
    throw new Error(
      "This coupon cannot be used for course payments."
    );
  }

  if (
    coupon.applicableCourses?.length &&
    !coupon.applicableCourses.some(
      (id) =>
        id.toString() === course._id.toString()
    )
  ) {
    throw new Error(
      "This coupon is not applicable to this course."
    );
  }

  if (
    coursePrice <
    Number(coupon.minimumAmount || 0)
  ) {
    throw new Error(
      `This coupon requires a minimum purchase of ${formatNaira(
        coupon.minimumAmount
      )}.`
    );
  }

  if (
    coupon.maxUsage !== null &&
    coupon.maxUsage !== undefined &&
    coupon.totalUsed >= coupon.maxUsage
  ) {
    throw new Error(
      "This coupon has reached its usage limit."
    );
  }

  const alreadyUsed = coupon.usedBy?.some(
    (entry) =>
      entry.user?.toString() === userId.toString()
  );

  if (alreadyUsed) {
    throw new Error(
      "You have already used this coupon."
    );
  }

  const userUsageCount = await Payment.countDocuments({
    student: userId,
    coupon: coupon._id,
    status: PAYMENT_STATUS.SUCCESS,
  });

  if (
    userUsageCount >=
    Number(coupon.maxUsagePerUser || 1)
  ) {
    throw new Error(
      "You have reached this coupon's usage limit."
    );
  }

  let discount = 0;

  if (coupon.discountType === "percentage") {
    discount =
      coursePrice *
      (Number(coupon.discountValue) / 100);
  } else {
    discount = Number(coupon.discountValue);
  }

  if (
    coupon.maxDiscount !== null &&
    coupon.maxDiscount !== undefined
  ) {
    discount = Math.min(
      discount,
      Number(coupon.maxDiscount)
    );
  }

  discount = roundMoney(
    Math.min(
      Math.max(discount, 0),
      coursePrice
    )
  );

  return {
    coupon,
    discount,
    finalPrice: roundMoney(
      coursePrice - discount
    ),
  };
};

// ============================================================
// CURRICULUM SNAPSHOT
// ============================================================

const buildCurriculumSnapshot = async (
  course,
  totalStages
) => {
  const modules = await Module.find({
    course: course._id,
  })
    .sort({ order: 1, createdAt: 1 })
    .select("_id title order accessStage");

  if (!modules.length) {
    throw new Error(
      "This course has no modules available for enrollment."
    );
  }

  for (const module of modules) {
    if (
      !Number.isInteger(module.accessStage) ||
      module.accessStage < 1 ||
      module.accessStage > totalStages
    ) {
      throw new Error(
        `Module "${module.title}" has an invalid access stage. Please contact the academy.`
      );
    }
  }

  if (totalStages > 1) {
    const stages = new Set(
      modules.map((module) => module.accessStage)
    );

    for (
      let stage = 1;
      stage <= totalStages;
      stage += 1
    ) {
      if (!stages.has(stage)) {
        throw new Error(
          `Course curriculum is missing modules for installment stage ${stage}.`
        );
      }
    }
  }

  return {
    version: 1,
    capturedAt: new Date(),

    modules: modules.map((module) => ({
      module: module._id,
      title: module.title,
      order: module.order,
      accessStage: module.accessStage,
    })),
  };
};

// ============================================================
// CREATE OR GET ENROLLMENT
// ============================================================

const createOrGetEnrollment = async ({
  course,
  studentId,
  paymentMode,
  couponCode,
}) => {
  let enrollment = await Enrollment.findOne({
    student: studentId,
    course: course._id,
  });

  if (enrollment) {
    if (
      ["paid", "partially_refunded", "refunded"].includes(
        enrollment.paymentStatus
      )
    ) {
      throw new Error(
        "You already have a payment record for this course."
      );
    }

    if (enrollment.paymentMode !== paymentMode) {
      throw new Error(
        "You already started enrollment using a different payment option."
      );
    }

    return enrollment;
  }

  const isInstallment =
    paymentMode === "installments";

  // Keep the curriculum stage structure even when
  // a student chooses to pay the full course price.
  const totalStages = course.installments?.enabled
    ? Number(course.installments.count)
    : 1;

  if (
    course.installments?.enabled &&
    (
      !Number.isInteger(totalStages) ||
      totalStages < 2
    )
  ) {
    throw new Error(
      "The course installment configuration is invalid."
    );
  }

  if (
    isInstallment &&
    !course.installments?.enabled
  ) {
    throw new Error(
      "Installment payment is not available for this course."
    );
  }

  const curriculumSnapshot =
    await buildCurriculumSnapshot(
      course,
      totalStages
    );

  const effectivePrice =
    getEffectiveCoursePrice(course);

  const couponResult = await validateCoupon({
    couponCode,
    course,
    userId: studentId,
    coursePrice: effectivePrice,
  });

  const originalPrice = roundMoney(
    Number(course.price)
  );

  const courseDiscount = roundMoney(
    originalPrice - effectivePrice
  );

  const installmentAmount = isInstallment
    ? getInstallmentAmount(
        couponResult.finalPrice,
        totalStages,
        1
      )
    : 0;

  enrollment = await Enrollment.create({
    student: studentId,
    course: course._id,

    status: "active",
    paymentMode,
    paymentStatus: "unpaid",

    priceSnapshot: {
      currency: PAYSTACK.CURRENCY,
      originalPrice,
      courseDiscount,
      referralDiscount: 0,
      couponDiscount: couponResult.discount,
      finalPrice: couponResult.finalPrice,
    },

    installmentPlan: {
      enabled: isInstallment,
      totalInstallments: isInstallment
        ? totalStages
        : 0,

      installmentAmount,

      interval: isInstallment
        ? course.installments.interval
        : undefined,

      paidInstallments: 0,
      paidAmount: 0,
      remainingAmount: couponResult.finalPrice,

      installments: isInstallment
        ? Array.from(
            { length: totalStages },
            (_, index) => ({
              number: index + 1,

              amount: getInstallmentAmount(
                couponResult.finalPrice,
                totalStages,
                index + 1
              ),

              dueAt: null,
              status: "pending",
              payment: null,
              paidAt: null,
            })
          )
        : [],
    },

    curriculumSnapshot,

    courseAccess: {
      totalStages,
      unlockedStages: 0,
      unlockedPercentage: 0,
      hasFullAccess: false,
      accessRevoked: false,
      revokedAt: null,
      reason: null,
    },

    enrolledAt: new Date(),
  });

  return enrollment;
};

// ============================================================
// INITIALIZE COURSE PAYMENT
// POST /payments/courses/:courseId/initialize
// ============================================================

export const initializeCoursePayment = asyncHandler(
  async (req, res) => {
    const { courseId } = req.params;

    const {
      paymentMode = "full",
      couponCode,
    } = req.body;

    if (!mongoose.isValidObjectId(courseId)) {
      return sendResponse(
        res,
        400,
        "Invalid course ID."
      );
    }

    if (
      !["full", "installments"].includes(paymentMode)
    ) {
      return sendResponse(
        res,
        400,
        "Invalid payment option."
      );
    }

    const course = await Course.findById(courseId);

    if (!course) {
      return sendResponse(
        res,
        404,
        "Course not found."
      );
    }

    if (course.status !== "published") {
      return sendResponse(
        res,
        400,
        "This course is not available for enrollment."
      );
    }

    if (
      course.isFree ||
      Number(course.price) <= 0
    ) {
      return sendResponse(
        res,
        400,
        "This is a free course. Use the free enrollment option."
      );
    }

    if (
      paymentMode === "installments" &&
      !course.installments?.enabled
    ) {
      return sendResponse(
        res,
        400,
        "Installment payment is not available for this course."
      );
    }

    const account = await getStudentAccount(
      req.user._id
    );

    if (!account) {
      return sendResponse(
        res,
        404,
        "Student account not found."
      );
    }

    const { user } = account;

    let enrollment;

    try {
      enrollment = await createOrGetEnrollment({
        course,
        studentId: user._id,
        paymentMode,
        couponCode,
      });
    } catch (error) {
      return sendResponse(
        res,
        400,
        error.message
      );
    }

    const isInstallment =
      paymentMode === "installments";

    const installmentNumber = isInstallment
      ? Number(
          enrollment.installmentPlan.paidInstallments || 0
        ) + 1
      : null;

    const totalInstallments = isInstallment
      ? Number(
          enrollment.installmentPlan.totalInstallments
        )
      : null;

    if (
      isInstallment &&
      installmentNumber > totalInstallments
    ) {
      return sendResponse(
        res,
        400,
        "All installments have already been paid."
      );
    }

    // Prevent duplicate pending transactions for
    // the same enrollment installment.
    const pendingQuery = {
      enrollment: enrollment._id,
      student: user._id,
      type: PAYMENT_TYPES.COURSE,
      status: PAYMENT_STATUS.PENDING,
      isInstallment,
      installmentNumber,
    };

    const existingPendingPayment =
      await Payment.findOne(pendingQuery);

    if (
      existingPendingPayment &&
      existingPendingPayment.metadata?.authorizationUrl
    ) {
      return sendResponse(
        res,
        200,
        "A payment is already awaiting completion.",
        {
          authorizationUrl:
            existingPendingPayment.metadata.authorizationUrl,

          accessCode:
            existingPendingPayment.metadata.accessCode,

          reference:
            existingPendingPayment.gatewayReference,

          paymentId:
            existingPendingPayment._id,

          amount:
            existingPendingPayment.finalAmount,

          currency: PAYSTACK.CURRENCY,
        }
      );
    }

    const originalPrice = roundMoney(
      Number(enrollment.priceSnapshot.originalPrice)
    );

    const finalCoursePrice = roundMoney(
      Number(enrollment.priceSnapshot.finalPrice)
    );

    let amount;
    let finalAmount;
    let discountAmount;

    if (isInstallment) {
      amount = getInstallmentAmount(
        originalPrice,
        totalInstallments,
        installmentNumber
      );

      finalAmount = getInstallmentAmount(
        finalCoursePrice,
        totalInstallments,
        installmentNumber
      );
    } else {
      amount = originalPrice;
      finalAmount = finalCoursePrice;
    }

    discountAmount = roundMoney(
      amount - finalAmount
    );

    if (finalAmount <= 0) {
      return sendResponse(
        res,
        400,
        "Invalid payment amount."
      );
    }

    const reference = generatePaymentReference();
    const invoiceId = generatePaymentInvoiceId();

    // Preserve the coupon reference for subsequent
    // installment payments as well.
    let paymentCoupon = null;

    if (couponCode) {
      paymentCoupon = await Coupon.findOne({
        code: String(couponCode)
          .trim()
          .toUpperCase(),
      }).select("_id");
    } else {
      const previousCouponPayment =
        await Payment.findOne({
          enrollment: enrollment._id,
          coupon: { $ne: null },
        }).select("coupon");

      paymentCoupon =
        previousCouponPayment?.coupon || null;
    }

    const payment = await Payment.create({
      student: user._id,
      course: course._id,
      enrollment: enrollment._id,

      coupon: paymentCoupon?._id || paymentCoupon || null,

      type: PAYMENT_TYPES.COURSE,

      amount,
      finalAmount,
      discountAmount,

      currency: PAYSTACK.CURRENCY,

      isInstallment,
      installmentNumber,
      totalInstallments,

      gateway: "paystack",
      gatewayReference: reference,
      idempotencyKey: crypto.randomUUID(),
      invoiceId,

      status: PAYMENT_STATUS.PENDING,

      metadata: {
        courseTitle: course.title,
        paymentMode,
        installmentNumber,
        totalInstallments,
        couponUsageRecorded: false,
        authorizationUrl: null,
        accessCode: null,
        receiptEmailSent: false,
      },
    });

    try {
      const paystackResponse =
        await initializePayment({
          email: user.email,
          amount: finalAmount,
          reference,

          metadata: {
            paymentId: payment._id.toString(),
            enrollmentId: enrollment._id.toString(),
            courseId: course._id.toString(),
            courseTitle: course.title,
            studentId: user._id.toString(),
            paymentMode,
            installmentNumber,
            totalInstallments,
            invoiceId,
          },

          callbackUrl:
            `${process.env.CLIENT_URL}/billing/verify`,
        });

      const authorization = paystackResponse?.data;

      if (
        !paystackResponse?.status ||
        !authorization?.authorization_url
      ) {
        throw new Error(
          "Paystack did not return a payment authorization URL."
        );
      }

      payment.metadata = {
        ...payment.metadata,

        authorizationUrl:
          authorization.authorization_url,

        accessCode:
          authorization.access_code,
      };

      payment.gatewayResponse =
        paystackResponse.data;

      await payment.save();

      enrollment.payment =
        enrollment.payment || payment._id;

      if (
        !enrollment.payments.some(
          (id) =>
            id.toString() === payment._id.toString()
        )
      ) {
        enrollment.payments.push(payment._id);
      }

      if (isInstallment) {
        const installment =
          enrollment.installmentPlan.installments.find(
            (item) =>
              item.number === installmentNumber
          );

        if (installment) {
          installment.payment = payment._id;
        }
      }

      await enrollment.save();

      return sendResponse(
        res,
        200,
        "Payment initialized successfully.",
        {
          authorizationUrl:
            authorization.authorization_url,

          accessCode:
            authorization.access_code,

          reference,
          paymentId: payment._id,
          invoiceId,
          amount: finalAmount,
          currency: PAYSTACK.CURRENCY,
          paymentMode,
          installmentNumber,
          totalInstallments,
        }
      );
    } catch (error) {
      payment.status = PAYMENT_STATUS.FAILED;
      payment.failureReason = error.message;

      await payment.save();

      throw error;
    }
  }
);

// ============================================================
// APPLY VERIFIED INSTALLMENT
// ============================================================

const applyVerifiedInstallment = async (
  payment,
  enrollment
) => {
  const installmentNumber =
    Number(payment.installmentNumber);

  const totalInstallments =
    Number(payment.totalInstallments);

  if (
    !installmentNumber ||
    !totalInstallments
  ) {
    throw new Error(
      "Installment payment information is incomplete."
    );
  }

  // Installments must be paid in sequence.
  const expectedPreviousInstallment =
    installmentNumber - 1;

  const remainingAmount = Math.max(
    0,
    roundMoney(
      Number(enrollment.installmentPlan.remainingAmount) -
      Number(payment.finalAmount)
    )
  );

  const isFinalInstallment =
    installmentNumber === totalInstallments;

  const wasUnpaid =
    enrollment.paymentStatus === "unpaid";

  const updatedEnrollment =
    await Enrollment.findOneAndUpdate(
      {
        _id: enrollment._id,

        "installmentPlan.paidInstallments":
          expectedPreviousInstallment,

        "installmentPlan.installments": {
          $elemMatch: {
            number: installmentNumber,
            status: {
              $in: ["pending", "overdue"],
            },
          },
        },
      },

      {
        $set: {
          "installmentPlan.installments.$.status":
            "paid",

          "installmentPlan.installments.$.paidAt":
            new Date(),

          "installmentPlan.installments.$.payment":
            payment._id,

          "installmentPlan.remainingAmount":
            remainingAmount,

          "courseAccess.unlockedStages":
            installmentNumber,

          "courseAccess.unlockedPercentage":
            roundMoney(
              (installmentNumber / totalInstallments) * 100
            ),

          "courseAccess.hasFullAccess":
            isFinalInstallment,

          paymentStatus: isFinalInstallment
            ? "paid"
            : "partially_paid",

          ...(isFinalInstallment && {
            "installmentPlan.fullyPaidAt":
              new Date(),

            "installmentPlan.remainingAmount": 0,
          }),
        },

        $inc: {
          "installmentPlan.paidInstallments": 1,

          "installmentPlan.paidAmount":
            Number(payment.finalAmount),
        },
      },

      { new: true }
    );

  if (!updatedEnrollment) {
    const currentEnrollment =
      await Enrollment.findById(enrollment._id);

    const alreadyPaid =
      currentEnrollment?.installmentPlan?.installments?.some(
        (item) =>
          item.number === installmentNumber &&
          item.status === "paid" &&
          item.payment?.toString() ===
            payment._id.toString()
      );

    if (alreadyPaid) {
      return {
        enrollment: currentEnrollment,
        firstPaymentApplied: false,
      };
    }

    throw new Error(
      "Could not update the installment record. Check the previous installment status."
    );
  }

  return {
    enrollment: updatedEnrollment,
    firstPaymentApplied: wasUnpaid,
  };
};

// ============================================================
// APPLY VERIFIED FULL PAYMENT
// ============================================================

const applyVerifiedFullPayment = async (
  payment,
  enrollment
) => {
  const wasUnpaid =
    enrollment.paymentStatus === "unpaid";

  const totalStages =
    Number(enrollment.courseAccess.totalStages || 1);

  const updatedEnrollment =
    await Enrollment.findOneAndUpdate(
      {
        _id: enrollment._id,
        paymentStatus: {
          $ne: "paid",
        },
        "courseAccess.hasFullAccess": false,
      },

      {
        $set: {
          paymentStatus: "paid",

          "courseAccess.unlockedStages":
            totalStages,

          "courseAccess.unlockedPercentage": 100,

          "courseAccess.hasFullAccess": true,

          "installmentPlan.paidAmount":
            Number(payment.finalAmount),

          "installmentPlan.remainingAmount": 0,

          "installmentPlan.fullyPaidAt":
            new Date(),
        },
      },

      { new: true }
    );

  if (!updatedEnrollment) {
    const currentEnrollment =
      await Enrollment.findById(enrollment._id);

    if (currentEnrollment?.paymentStatus === "paid") {
      return {
        enrollment: currentEnrollment,
        firstPaymentApplied: false,
      };
    }

    throw new Error(
      "Could not update the full payment enrollment."
    );
  }

  return {
    enrollment: updatedEnrollment,
    firstPaymentApplied: wasUnpaid,
  };
};

// ============================================================
// RECORD COUPON USAGE
// ============================================================

const recordCouponUsage = async (payment) => {
  if (!payment.coupon) return;

  // Claim this payment's coupon usage only once.
  const claimedPayment =
    await Payment.findOneAndUpdate(
      {
        _id: payment._id,
        "metadata.couponUsageRecorded": {
          $ne: true,
        },
      },

      {
        $set: {
          "metadata.couponUsageRecorded": true,
        },
      },

      { new: true }
    );

  if (!claimedPayment) return;

  const coupon = await Coupon.findById(
    payment.coupon
  );

  if (!coupon) return;

  const alreadyUsed = coupon.usedBy?.some(
    (entry) =>
      entry.user?.toString() ===
      payment.student.toString()
  );

  if (alreadyUsed) return;

  const filter = {
    _id: coupon._id,
    "usedBy.user": {
      $ne: payment.student,
    },
  };

  if (
    coupon.maxUsage !== null &&
    coupon.maxUsage !== undefined
  ) {
    filter.totalUsed = {
      $lt: coupon.maxUsage,
    };
  }

  await Coupon.updateOne(
    filter,

    {
      $inc: {
        totalUsed: 1,
      },

      $push: {
        usedBy: {
          user: payment.student,
          usedAt: new Date(),
        },
      },
    }
  );
};

// ============================================================
// SEND PAYMENT RECEIPT
// ============================================================

const sendPaymentReceipt = async (
  payment,
  user,
  course
) => {
  if (payment.metadata?.receiptEmailSent) {
    return;
  }

  const installmentLabel = payment.isInstallment
    ? `Installment ${payment.installmentNumber} of ${payment.totalInstallments}`
    : "Full course payment";

  const html = paymentReceiptTemplate({
    firstName: user.firstName,

    invoiceId: payment.invoiceId,

    courseTitle:
      course?.title ||
      payment.metadata?.courseTitle ||
      "Course",

    installmentLabel,

    amount: formatNaira(
      payment.finalAmount
    ),

    date: new Date(
      payment.paidAt || Date.now()
    ).toLocaleString("en-NG", {
      dateStyle: "medium",
      timeStyle: "short",
    }),

    gateway: payment.gateway,

    reference: payment.gatewayReference,
  });

  await sendEmail({
    to: user.email,
    subject: EMAIL_SUBJECTS.PAYMENT_RECEIPT,
    html,
  });

  await Payment.updateOne(
    { _id: payment._id },

    {
      $set: {
        "metadata.receiptEmailSent": true,
      },
    }
  );
};

// ============================================================
// VERIFY COURSE PAYMENT
// POST /payments/verify
// ============================================================

export const verifyCoursePayment = asyncHandler(
  async (req, res) => {
    const { reference } = req.body;

    if (!reference) {
      return sendResponse(
        res,
        400,
        "Payment reference is required."
      );
    }

    const payment = await Payment.findOne({
      gatewayReference: reference,
      student: req.user._id,
      type: PAYMENT_TYPES.COURSE,
    });

    if (!payment) {
      return sendResponse(
        res,
        404,
        "Payment record not found."
      );
    }

    const enrollment =
      await Enrollment.findById(payment.enrollment);

    if (!enrollment) {
      return sendResponse(
        res,
        404,
        "Enrollment record not found."
      );
    }

    const account = await getStudentAccount(
      req.user._id
    );

    if (!account) {
      return sendResponse(
        res,
        404,
        "Student account not found."
      );
    }

    const { student, user } = account;

    // --------------------------------------------------------
    // VERIFY WITH PAYSTACK
    // --------------------------------------------------------

    if (
      payment.status !== PAYMENT_STATUS.SUCCESS
    ) {
      const verification =
        await verifyPayment(reference);

      const transaction = verification?.data;

      if (!verification?.status || !transaction) {
        return sendResponse(
          res,
          400,
          "Could not verify this payment with Paystack."
        );
      }

      if (transaction.status !== "success") {
        const transactionStatus =
          String(transaction.status || "").toLowerCase();

        if (
          ["failed", "abandoned"].includes(
            transactionStatus
          )
        ) {
          payment.status = PAYMENT_STATUS.FAILED;

          payment.failureReason =
            transaction.gateway_response ||
            "Payment was not successful.";

          await payment.save();
        }

        return sendResponse(
          res,
          400,
          "Payment has not been confirmed as successful.",
          {
            paymentStatus: transaction.status,
            reference,
          }
        );
      }

      if (
        transaction.reference !==
        payment.gatewayReference
      ) {
        return sendResponse(
          res,
          400,
          "Payment reference mismatch."
        );
      }

      const expectedKobo = Math.round(
        Number(payment.finalAmount) * 100
      );

      if (
        transaction.currency !== PAYSTACK.CURRENCY ||
        Number(transaction.amount) !== expectedKobo
      ) {
        return sendResponse(
          res,
          400,
          "The verified payment amount does not match this enrollment."
        );
      }

      if (
        transaction.customer?.email &&
        transaction.customer.email.toLowerCase() !==
          user.email.toLowerCase()
      ) {
        return sendResponse(
          res,
          400,
          "The payment customer does not match this student account."
        );
      }

      payment.status = PAYMENT_STATUS.SUCCESS;

      payment.paidAt = transaction.paid_at
        ? new Date(transaction.paid_at)
        : new Date();

      payment.verifiedAt = new Date();

      payment.gatewayResponse = transaction;

      await payment.save();
    }

    // --------------------------------------------------------
    // UPDATE ENROLLMENT ACCESS
    // --------------------------------------------------------

    let result;

    if (payment.isInstallment) {
      result = await applyVerifiedInstallment(
        payment,
        enrollment
      );
    } else {
      result = await applyVerifiedFullPayment(
        payment,
        enrollment
      );
    }

    const updatedEnrollment = result.enrollment;

    if (!updatedEnrollment) {
      return sendResponse(
        res,
        500,
        "Payment was verified, but enrollment access could not be updated. Please contact support."
      );
    }

    // --------------------------------------------------------
    // UPDATE ENROLLMENT STATISTICS ON FIRST PAYMENT ONLY
    // --------------------------------------------------------

    if (result.firstPaymentApplied) {
      await Promise.all([
        Course.updateOne(
          { _id: enrollment.course },

          {
            $inc: {
              totalStudents: 1,
            },
          }
        ),

        Student.updateOne(
          { _id: student._id },

          {
            $inc: {
              totalCoursesEnrolled: 1,
            },
          }
        ),
      ]);
    }

    // --------------------------------------------------------
    // RECORD COUPON USAGE
    // --------------------------------------------------------

    try {
      await recordCouponUsage(payment);
    } catch (couponError) {
      console.error(
        "Coupon usage recording failed:",
        couponError.message
      );
    }

    // --------------------------------------------------------
    // SEND RECEIPT
    // --------------------------------------------------------

    const course = await Course.findById(
      payment.course
    ).select("title");

    try {
      await sendPaymentReceipt(
        payment,
        user,
        course
      );
    } catch (emailError) {
      console.error(
        "Payment receipt email failed:",
        emailError.message
      );
    }

    // --------------------------------------------------------
    // RESPONSE
    // --------------------------------------------------------

    const refreshedPayment =
      await Payment.findById(payment._id)
        .populate("course", "title slug")
        .populate("enrollment");

    return sendResponse(
      res,
      200,
      "Payment verified successfully.",

      {
        payment: refreshedPayment,

        enrollment: updatedEnrollment,

        courseAccess:
          updatedEnrollment.courseAccess,
      }
    );
  }
);

// ============================================================
// PAYMENT HISTORY
// GET /payments/history
// ============================================================

export const getPaymentHistory = asyncHandler(
  async (req, res) => {
    const page = Math.max(
      Number(req.query.page) || 1,
      1
    );

    const limit = Math.min(
      Math.max(
        Number(req.query.limit) || 10,
        1
      ),
      100
    );

    const filter = {
      student: req.user._id,
      type: PAYMENT_TYPES.COURSE,
    };

    const [payments, total] = await Promise.all([
      Payment.find(filter)
        .populate(
          "course",
          "title slug thumbnail"
        )
        .populate(
          "enrollment",
          "paymentMode paymentStatus"
        )
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),

      Payment.countDocuments(filter),
    ]);

    return sendResponse(
      res,
      200,
      "Payment history retrieved successfully.",

      {
        payments,

        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      }
    );
  }
);

// ============================================================
// GET PAYMENT RECEIPT
// GET /payments/receipts/:id
// ============================================================

export const getReceipt = asyncHandler(
  async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return sendResponse(
        res,
        400,
        "Invalid payment ID."
      );
    }

    const payment = await Payment.findOne({
      _id: req.params.id,
      student: req.user._id,
      type: PAYMENT_TYPES.COURSE,
      status: PAYMENT_STATUS.SUCCESS,
    })
      .populate("course", "title slug")
      .populate(
        "enrollment",
        "paymentMode paymentStatus"
      );

    if (!payment) {
      return sendResponse(
        res,
        404,
        "Payment receipt not found."
      );
    }

    return sendResponse(
      res,
      200,
      "Payment receipt retrieved successfully.",

      {
        receipt: {
          invoiceId: payment.invoiceId,

          reference:
            payment.gatewayReference,

          course: payment.course,

          paymentMode: payment.isInstallment
            ? "installments"
            : "full",

          installmentNumber:
            payment.installmentNumber,

          totalInstallments:
            payment.totalInstallments,

          amount: payment.amount,

          discountAmount:
            payment.discountAmount,

          amountPaid:
            payment.finalAmount,

          currency: payment.currency,

          gateway: payment.gateway,

          paidAt: payment.paidAt,

          verifiedAt: payment.verifiedAt,

          status: payment.status,
        },
      }
    );
  }
);

