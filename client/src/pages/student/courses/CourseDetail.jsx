import { useEffect, useMemo, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";

import {
  getCourse,
  enrollCourse,
  addToWishlist,
} from "../../../services/student/courseService";

import { initializeCoursePayment } from "../../../services/student/paymentService";

import { toast } from "react-hot-toast";

import Badge from "../../../components/common/Badge";
import ProgressBar from "../../../components/common/ProgressBar";
import { SkeletonCard } from "../../../components/common/Skeleton";

// ------------------------------------------------------------
// HELPERS
// ------------------------------------------------------------

const formatNaira = (amount) =>
  `₦${Number(amount || 0).toLocaleString("en-NG", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;

const getResponseData = (response) =>
  response?.data?.data ?? response?.data ?? {};

const getCourseThumbnail = (course) => {
  const thumbnail = course?.thumbnail;

  if (!thumbnail || thumbnail.isActive === false) {
    return "";
  }

  return thumbnail.image?.url || "";
};

const getEffectivePrice = (course) => {
  const discountActive =
    Number(course?.discountPrice) > 0 &&
    (!course?.discountExpiry || new Date(course.discountExpiry) > new Date());

  return Number(discountActive ? course.discountPrice : course?.price || 0);
};

const getPaymentStatusLabel = (status) => {
  const labels = {
    unpaid: "Payment pending",
    partially_paid: "Partially paid",
    paid: "Fully paid",
    partially_refunded: "Partially refunded",
    refunded: "Refunded",
  };

  return labels[status] || "Payment status unavailable";
};

// ------------------------------------------------------------
// COMPONENT
// ------------------------------------------------------------

export default function CourseDetail() {
  const { id } = useParams();
  const navigate = useNavigate();

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [enrolling, setEnrolling] = useState(false);
  const [paying, setPaying] = useState(false);
  const [wishlisting, setWishlisting] = useState(false);

  const [paymentMode, setPaymentMode] = useState("full");
  const [couponCode, setCouponCode] = useState("");

  // ----------------------------------------------------------
  // LOAD COURSE
  // ----------------------------------------------------------

  useEffect(() => {
    let mounted = true;

    setLoading(true);

    getCourse(id)
      .then((response) => {
        if (mounted) {
          setData(getResponseData(response));
        }
      })
      .catch((error) => {
        if (mounted) {
          toast.error(error.response?.data?.message || "Course not found");

          setData(null);
        }
      })
      .finally(() => {
        if (mounted) {
          setLoading(false);
        }
      });

    return () => {
      mounted = false;
    };
  }, [id]);

  // ----------------------------------------------------------
  // COURSE DATA
  // ----------------------------------------------------------

  const course = data?.course;
  const enrollment = data?.enrollment || null;

  const thumbnailUrl = getCourseThumbnail(course);

  const isEnrolled = Boolean(data?.isEnrolled || enrollment);

  const effectivePrice = useMemo(() => getEffectivePrice(course), [course]);

  const isFree = Boolean(course?.isFree || effectivePrice <= 0);

  const installmentEnabled = Boolean(
    course?.installments?.enabled && Number(course.installments.count) >= 2,
  );

  const totalInstallments = Number(course?.installments?.count || 0);

  const savedPaymentMode = enrollment?.paymentMode;

  const paidAmount = Number(enrollment?.installmentPlan?.paidAmount || 0);

  const remainingAmount = Number(
    enrollment?.installmentPlan?.remainingAmount ??
      enrollment?.priceSnapshot?.finalPrice ??
      effectivePrice,
  );

  const paidInstallments = Number(
    enrollment?.installmentPlan?.paidInstallments || 0,
  );

  const access = enrollment?.courseAccess || {};

  const paymentStatus = enrollment?.paymentStatus || "unpaid";

  const hasFullAccess = Boolean(
    access.hasFullAccess || paymentStatus === "paid",
  );

  const accessRevoked = Boolean(access.accessRevoked);

  const courseDiscountActive =
    Number(course?.discountPrice) > 0 &&
    (!course?.discountExpiry || new Date(course.discountExpiry) > new Date());

  const courseProgress = Number(enrollment?.progress || 0);

  // ----------------------------------------------------------
  // FREE ENROLLMENT
  // ----------------------------------------------------------

  const handleFreeEnrollment = async () => {
    if (!isFree || enrolling) return;

    setEnrolling(true);

    try {
      await enrollCourse(id);

      toast.success("You have enrolled successfully!");

      const response = await getCourse(id);

      setData(getResponseData(response));
    } catch (error) {
      toast.error(error.response?.data?.message || "Free enrollment failed.");
    } finally {
      setEnrolling(false);
    }
  };

  // ----------------------------------------------------------
  // PAYMENT INITIALIZATION
  // ----------------------------------------------------------

  const handlePayment = async () => {
    if (paying || isFree || accessRevoked) {
      return;
    }

    const selectedMode = enrollment ? savedPaymentMode : paymentMode;

    if (selectedMode === "installments" && !installmentEnabled && !enrollment) {
      toast.error("Installment payment is unavailable.");

      return;
    }

    setPaying(true);

    try {
      const payload = {
        paymentMode: selectedMode,
      };

      if (!enrollment && couponCode.trim()) {
        payload.couponCode = couponCode.trim().toUpperCase();
      }

      const response = await initializeCoursePayment(id, payload);

      const payment = getResponseData(response);

      if (!payment.authorizationUrl) {
        throw new Error("Payment authorization URL was not returned.");
      }

      toast.success("Redirecting to secure payment...");

      window.location.assign(payment.authorizationUrl);
    } catch (error) {
      toast.error(
        error.response?.data?.message ||
          error.message ||
          "Could not initialize payment.",
      );

      setPaying(false);
    }
  };

  // ----------------------------------------------------------
  // WISHLIST
  // ----------------------------------------------------------

  const handleWishlist = async () => {
    if (wishlisting) return;

    setWishlisting(true);

    try {
      await addToWishlist(id);

      toast.success("Course added to your wishlist.");
    } catch (error) {
      toast.error(
        error.response?.data?.message || "Could not add course to wishlist.",
      );
    } finally {
      setWishlisting(false);
    }
  };

  // ----------------------------------------------------------
  // CONTINUE LEARNING
  // ----------------------------------------------------------

  const handleContinue = () => {
    if (course?.firstLesson) {
      navigate(`/student/courses/${id}/lesson/${course.firstLesson}`);

      return;
    }

    navigate(`/student/courses/${id}`);
  };

  // ----------------------------------------------------------
  // LOADING
  // ----------------------------------------------------------

  if (loading) {
    return (
      <div className="space-y-4">
        {[...Array(4)].map((_, index) => (
          <SkeletonCard key={index} />
        ))}
      </div>
    );
  }

  // ----------------------------------------------------------
  // NOT FOUND
  // ----------------------------------------------------------

  if (!data || !course) {
    return (
      <div className="bg-surface border border-border rounded-2xl p-8 text-center">
        <p className="text-sm text-muted">This course could not be found.</p>

        <button
          onClick={() => navigate("/student/courses")}
          className="mt-4 text-sm font-semibold text-accent"
        >
          Back to courses
        </button>
      </div>
    );
  }

  // ----------------------------------------------------------
  // RENDER
  // ----------------------------------------------------------

  return (
    <div className="space-y-5 fi">
      {/* COURSE OVERVIEW */}

      <section className="bg-surface border border-border rounded-2xl overflow-hidden">
        <div className="h-44 sm:h-56 bg-accentDim relative flex items-center justify-center">
          {thumbnailUrl ? (
            <img
              src={thumbnailUrl}
              alt={course.title}
              className="w-full h-full object-cover"
            />
          ) : (
            <span className="text-6xl">📚</span>
          )}

          <div className="absolute top-3 right-3">
            <Badge variant={isFree ? "green" : "accent"}>
              {isFree ? "Free course" : "Paid course"}
            </Badge>
          </div>
        </div>

        <div className="p-5">
          <div className="flex flex-wrap gap-2 mb-3">
            {course.level && <Badge variant="accent">{course.level}</Badge>}

            {course.category?.name && (
              <Badge variant="green">{course.category.name}</Badge>
            )}

            {installmentEnabled && (
              <Badge variant="default">Installments available</Badge>
            )}
          </div>

          <h1 className="dsp text-xl sm:text-2xl font-bold text-text mb-2">
            {course.title}
          </h1>

          <p className="text-sm text-muted leading-6">{course.description}</p>

          <div className="flex flex-wrap gap-4 mt-4 text-xs text-muted">
            <span>👥 {course.totalStudents || 0} students</span>

            <span>★ {course.averageRating || "New"}</span>

            {course.duration && <span>◷ {course.duration}</span>}
          </div>

          <div className="flex items-center justify-between gap-3 mt-5 pt-4 border-t border-border">
            <div>
              {isFree ? (
                <p className="text-lg font-bold text-accent">Free</p>
              ) : (
                <>
                  <p className="text-xl font-bold text-text">
                    {formatNaira(effectivePrice)}
                  </p>

                  {courseDiscountActive && (
                    <p className="text-xs text-muted line-through">
                      {formatNaira(course.price)}
                    </p>
                  )}
                </>
              )}
            </div>

            {!isEnrolled && (
              <button
                onClick={handleWishlist}
                disabled={wishlisting}
                className="border border-border rounded-xl px-4 py-2.5 text-xs font-semibold text-text hover:border-accent transition disabled:opacity-50"
              >
                {wishlisting ? "Saving..." : "♡ Wishlist"}
              </button>
            )}
          </div>
        </div>
      </section>

      {/* ENROLLED STUDENT PAYMENT AND ACCESS */}

      {isEnrolled && (
        <section className="bg-surface border border-border rounded-2xl p-5">
          <div className="flex items-center justify-between gap-3 mb-4">
            <h2 className="dsp text-sm font-bold text-text">Your enrollment</h2>

            <Badge
              variant={
                paymentStatus === "paid"
                  ? "green"
                  : paymentStatus === "partially_paid"
                    ? "warning"
                    : "default"
              }
            >
              {getPaymentStatusLabel(paymentStatus)}
            </Badge>
          </div>

          <div className="grid grid-cols-2 gap-3 mb-4">
            <div className="bg-background rounded-xl p-3">
              <p className="text-xs text-muted mb-1">Payment option</p>

              <p className="text-sm font-semibold text-text capitalize">
                {savedPaymentMode || "Not specified"}
              </p>
            </div>

            <div className="bg-background rounded-xl p-3">
              <p className="text-xs text-muted mb-1">Amount paid</p>

              <p className="text-sm font-semibold text-text">
                {formatNaira(paidAmount)}
              </p>
            </div>
          </div>

          {savedPaymentMode === "installments" && (
            <div className="space-y-3 mb-4">
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted">Installments completed</span>

                <span className="font-semibold text-text">
                  {paidInstallments} of{" "}
                  {enrollment.installmentPlan?.totalInstallments ||
                    totalInstallments}
                </span>
              </div>

              <ProgressBar
                value={paidInstallments}
                max={
                  enrollment.installmentPlan?.totalInstallments ||
                  totalInstallments ||
                  1
                }
                height="sm"
              />

              <div className="flex items-center justify-between text-xs">
                <span className="text-muted">Remaining balance</span>

                <span className="font-bold text-text">
                  {formatNaira(remainingAmount)}
                </span>
              </div>
            </div>
          )}

          <div className="mb-4">
            <div className="flex items-center justify-between text-xs mb-2">
              <span className="text-muted">Learning progress</span>

              <span className="font-semibold text-text">{courseProgress}%</span>
            </div>

            <ProgressBar value={courseProgress} max={100} height="sm" />
          </div>

          <div className="bg-background rounded-xl p-3 mb-4">
            <p className="text-xs text-muted mb-1">Course access</p>

            <p className="text-sm font-semibold text-text">
              {access.hasFullAccess
                ? "Full course access"
                : `${access.unlockedStages || 0} of ${
                    access.totalStages || 1
                  } stages unlocked`}
            </p>

            {!access.hasFullAccess && (
              <p className="text-xs text-muted mt-1">
                Your next stage becomes available after the next installment is
                successfully verified.
              </p>
            )}
          </div>

          {accessRevoked ? (
            <div className="rounded-xl bg-red-500/10 border border-red-500/20 p-3">
              <p className="text-sm font-semibold text-red-500">
                Course access is currently restricted.
              </p>

              <p className="text-xs text-muted mt-1">
                Please contact academy support for assistance.
              </p>
            </div>
          ) : hasFullAccess || isFree ? (
            <button
              onClick={handleContinue}
              className="w-full bg-accent hover:bg-accent/90 text-white font-semibold py-3 rounded-xl text-sm transition"
            >
              Continue Learning →
            </button>
          ) : (
            <button
              onClick={handlePayment}
              disabled={paying || paymentStatus === "refunded"}
              className="w-full bg-accent hover:bg-accent/90 text-white font-semibold py-3 rounded-xl text-sm transition disabled:opacity-50"
            >
              {paying
                ? "Preparing payment..."
                : `Pay Next Installment — ${formatNaira(
                    enrollment.installmentPlan?.installments?.find(
                      (item) =>
                        item.status === "pending" || item.status === "overdue",
                    )?.amount || remainingAmount,
                  )}`}
            </button>
          )}
        </section>
      )}

      {/* NEW ENROLLMENT / PAYMENT OPTIONS */}

      {!isEnrolled && (
        <section className="bg-surface border border-border rounded-2xl p-5">
          <h2 className="dsp text-sm font-bold text-text mb-1">
            {isFree ? "Start learning" : "Choose your payment option"}
          </h2>

          <p className="text-xs text-muted mb-4">
            {isFree
              ? "Enroll in this course at no cost."
              : "Choose how you want to pay for this course."}
          </p>

          {isFree ? (
            <button
              onClick={handleFreeEnrollment}
              disabled={enrolling}
              className="w-full bg-accent hover:bg-accent/90 text-white font-semibold py-3 rounded-xl text-sm transition disabled:opacity-50"
            >
              {enrolling ? "Enrolling..." : "Enroll for Free"}
            </button>
          ) : (
            <>
              <div className="space-y-3">
                {/* FULL PAYMENT */}

                <button
                  type="button"
                  onClick={() => setPaymentMode("full")}
                  className={`w-full text-left border rounded-xl p-4 transition ${
                    paymentMode === "full"
                      ? "border-accent bg-accent/5"
                      : "border-border hover:border-accent/40"
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-text">
                        Pay in full
                      </p>

                      <p className="text-xs text-muted mt-1">
                        Pay once and unlock all course stages after
                        verification.
                      </p>
                    </div>

                    <span
                      className={`w-4 h-4 rounded-full border-2 mt-1 shrink-0 ${
                        paymentMode === "full"
                          ? "border-accent bg-accent"
                          : "border-muted"
                      }`}
                    />
                  </div>

                  <p className="text-lg font-bold text-text mt-3">
                    {formatNaira(effectivePrice)}
                  </p>
                </button>

                {/* INSTALLMENT PAYMENT */}

                {installmentEnabled && (
                  <button
                    type="button"
                    onClick={() => setPaymentMode("installments")}
                    className={`w-full text-left border rounded-xl p-4 transition ${
                      paymentMode === "installments"
                        ? "border-accent bg-accent/5"
                        : "border-border hover:border-accent/40"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-sm font-semibold text-text">
                          Pay in installments
                        </p>

                        <p className="text-xs text-muted mt-1">
                          Pay in {totalInstallments} stages and unlock course
                          content progressively.
                        </p>
                      </div>

                      <span
                        className={`w-4 h-4 rounded-full border-2 mt-1 shrink-0 ${
                          paymentMode === "installments"
                            ? "border-accent bg-accent"
                            : "border-muted"
                        }`}
                      />
                    </div>

                    <p className="text-lg font-bold text-text mt-3">
                      {formatNaira(
                        Math.round((effectivePrice / totalInstallments) * 100) /
                          100,
                      )}

                      <span className="text-xs text-muted font-normal">
                        {" "}
                        approximately per installment
                      </span>
                    </p>

                    <p className="text-xs text-muted mt-1 capitalize">
                      {course.installments.interval || "Scheduled"} payment
                      interval
                    </p>
                  </button>
                )}
              </div>

              {/* COUPON */}

              <div className="mt-4">
                <label className="block text-xs font-semibold text-text mb-2">
                  Coupon code (optional)
                </label>

                <input
                  type="text"
                  value={couponCode}
                  onChange={(event) =>
                    setCouponCode(event.target.value.toUpperCase())
                  }
                  placeholder="Enter coupon code"
                  className="w-full bg-background border border-border rounded-xl px-4 py-3 text-sm text-text outline-none focus:border-accent"
                />

                <p className="text-xs text-muted mt-1">
                  Any valid discount will be applied when payment is
                  initialized.
                </p>
              </div>

              {/* PAYMENT BUTTON */}

              <button
                onClick={handlePayment}
                disabled={paying}
                className="w-full mt-5 bg-accent hover:bg-accent/90 text-white font-semibold py-3 rounded-xl text-sm transition disabled:opacity-50"
              >
                {paying
                  ? "Preparing secure payment..."
                  : `Continue to Payment — ${formatNaira(
                      paymentMode === "full"
                        ? effectivePrice
                        : Math.round(
                            (effectivePrice / totalInstallments) * 100,
                          ) / 100,
                    )}`}
              </button>

              <p className="text-center text-xs text-muted mt-3">
                Secure payment powered by Paystack. Your course access is
                updated only after payment verification.
              </p>
            </>
          )}
        </section>
      )}

      {/* INSTRUCTOR */}

      <section className="bg-surface border border-border rounded-2xl p-4">
        <h2 className="dsp text-sm font-bold text-text mb-3">Instructor</h2>

        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-accentDim flex items-center justify-center text-base shrink-0">
            👨‍🏫
          </div>

          <div>
            <p className="text-sm font-semibold text-text">
              {course.instructor?.firstName} {course.instructor?.lastName}
            </p>

            <p className="text-xs text-muted">{course.instructor?.headline}</p>
          </div>
        </div>
      </section>

      {/* REVIEWS */}

      {data.reviews?.length > 0 && (
        <section className="bg-surface border border-border rounded-2xl p-4">
          <h2 className="dsp text-sm font-bold text-text mb-3">
            Reviews ({data.reviews.length})
          </h2>

          <div className="space-y-3">
            {data.reviews.slice(0, 5).map((review) => (
              <div
                key={review._id}
                className="border-b border-border pb-3 last:border-0"
              >
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-xs font-semibold text-text">
                    {review.student?.firstName} {review.student?.lastName}
                  </span>

                  <span className="text-yellow text-xs">
                    {"★".repeat(review.rating || 0)}
                  </span>
                </div>

                <p className="text-xs text-muted">{review.review}</p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
