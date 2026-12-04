import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { toast } from "react-hot-toast";

import {
  getCourse,
  enrollCourse,
  addToWishlist,
} from "../../../services/student/courseService";

import {
  initializeCoursePayment,
  verifyPayment,
} from "../../../services/student/paymentService";

import Badge from "../../../components/common/Badge";
import ProgressBar from "../../../components/common/ProgressBar";
import { SkeletonCard } from "../../../components/common/Skeleton";

import {
  formatNaira,
  getCourseThumbnail,
  getEffectivePrice,
  getNextInstallment,
  getPaymentLabel,
  getRemainingAmount,
  getResponseData,
  isDiscountActive,
  isFreeCourse,
  isPaidEnrollment,
  isPendingEnrollment,
} from "../../../utils/courseHelpers";

// ------------------------------------------------------------
// CONSTANTS
// ------------------------------------------------------------

const STEPS = ["Choose plan", "Pay securely", "Start learning"];
const VERIFY_ATTEMPTS = 10;
const VERIFY_DELAY_MS = 3000;

// ------------------------------------------------------------
// HELPERS
// ------------------------------------------------------------

const getPendingPayment = (data) =>
  data?.pendingPayment || data?.payment || data?.pendingTransaction || null;

const toValidAmount = (...values) => {
  for (const value of values) {
    if (value === null || value === undefined || value === "") continue;

    const amount = Number(value);

    if (Number.isFinite(amount) && amount >= 0) {
      return amount;
    }
  }

  return null;
};

// Amount due for the existing transaction.
// Do not substitute the latest advertised course price.
const getPendingAmount = (payment, enrollment) => {
  const savedAmount = toValidAmount(
    payment?.finalAmount,
    payment?.amount,
    payment?.metadata?.finalAmount,
    payment?.metadata?.checkoutSnapshot?.finalAmount,
  );

  if (savedAmount !== null) return savedAmount;

  // Fallback only for legacy enrollment-based pending records.
  if (enrollment) {
    if (enrollment.paymentMode === "installments") {
      return toValidAmount(
        getNextInstallment(enrollment)?.amount,
        getRemainingAmount(enrollment),
      );
    }

    return toValidAmount(getRemainingAmount(enrollment));
  }

  return null;
};

// Original full course price saved at checkout.
const getOriginalCoursePrice = (payment, enrollment) => {
  const snapshot = payment?.metadata?.checkoutSnapshot || {};

  const priceSnapshot =
    snapshot.priceSnapshot ||
    snapshot.coursePriceSnapshot ||
    payment?.priceSnapshot ||
    enrollment?.priceSnapshot ||
    {};

  const savedCourse = snapshot.course || {};

  return toValidAmount(
    snapshot.effectivePrice,
    snapshot.coursePrice,
    snapshot.originalCoursePrice,
    snapshot.price,
    snapshot.priceAtCheckout,
    snapshot.finalCoursePrice,
    snapshot.course?.effectivePrice,
    snapshot.course?.price,
    snapshot.course?.finalPrice,
    priceSnapshot.effectivePrice,
    priceSnapshot.coursePrice,
    priceSnapshot.originalPrice,
    priceSnapshot.finalPrice,
    priceSnapshot.price,
    savedCourse.effectivePrice,
    savedCourse.price,
    enrollment?.coursePriceSnapshot?.effectivePrice,
    enrollment?.coursePriceSnapshot?.price,
    enrollment?.coursePriceSnapshot?.finalPrice,
  );
};

const getPaymentMode = (payment, enrollment) =>
  payment?.metadata?.paymentMode ||
  payment?.paymentMode ||
  enrollment?.paymentMode ||
  "full";

const hasDifferentPrice = (originalPrice, currentPrice) =>
  originalPrice !== null &&
  currentPrice !== null &&
  Math.abs(originalPrice - currentPrice) > 0.009;

const wait = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

// ------------------------------------------------------------
// SMALL COMPONENTS
// ------------------------------------------------------------

function StepsBar({ current }) {
  return (
    <div className="flex items-center gap-2 mb-5">
      {STEPS.map((label, index) => {
        const done = index < current;
        const active = index === current;

        return (
          <div key={label} className="flex items-center gap-2 flex-1 min-w-0">
            <span
              className={`w-6 h-6 rounded-full text-[10px] font-bold flex items-center justify-center shrink-0 border ${
                done
                  ? "bg-accent border-accent text-white"
                  : active
                    ? "border-accent text-accent"
                    : "border-border text-muted"
              }`}
            >
              {done ? "✓" : index + 1}
            </span>

            <span
              className={`text-[11px] truncate ${
                active || done ? "text-text font-semibold" : "text-muted"
              }`}
            >
              {label}
            </span>

            {index < STEPS.length - 1 && (
              <span className="h-px flex-1 bg-border hidden sm:block" />
            )}
          </div>
        );
      })}
    </div>
  );
}

function PlanOption({
  selected,
  disabled,
  onSelect,
  title,
  description,
  amount,
  note,
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onSelect}
      className={`w-full text-left border rounded-xl p-4 transition disabled:cursor-default ${
        selected
          ? "border-accent bg-accent/5"
          : "border-border hover:border-accent/40"
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-text">{title}</p>
          <p className="text-xs text-muted mt-1">{description}</p>
        </div>

        <span
          className={`w-4 h-4 rounded-full border-2 mt-1 shrink-0 ${
            selected ? "border-accent bg-accent" : "border-muted"
          }`}
        />
      </div>

      <p className="text-lg font-bold text-text mt-3">
        {amount}
        {note && (
          <span className="text-xs text-muted font-normal"> {note}</span>
        )}
      </p>
    </button>
  );
}

// ------------------------------------------------------------
// ENROLLED PANEL
// ------------------------------------------------------------

function EnrolledPanel({
  enrollment,
  course,
  effectivePrice,
  totalInstallments,
  paying,
  onPayNext,
  onContinue,
}) {
  const access = enrollment?.courseAccess || {};
  const paymentStatus = enrollment?.paymentStatus || "paid";
  const mode = enrollment?.paymentMode;

  const paidAmount = Number(enrollment?.installmentPlan?.paidAmount || 0);

  const paidInstallments = Number(
    enrollment?.installmentPlan?.paidInstallments || 0,
  );

  const planTotal =
    Number(enrollment?.installmentPlan?.totalInstallments) ||
    totalInstallments ||
    1;

  const remaining = getRemainingAmount(enrollment, effectivePrice);
  const nextInstallment = getNextInstallment(enrollment);
  const progress = Number(enrollment?.progress || 0);

  const accessRevoked = Boolean(access.accessRevoked);

  const free = isFreeCourse(course) || enrollment?.paymentMode === "free";

  const hasFullAccess = Boolean(
    access.hasFullAccess || paymentStatus === "paid" || free,
  );

  const canLearn =
    !accessRevoked && (hasFullAccess || Number(access.unlockedStages) > 0);

  const needsNextPayment =
    mode === "installments" && !hasFullAccess && paymentStatus !== "refunded";

  return (
    <section className="bg-surface border border-border rounded-2xl p-5">
      <StepsBar current={3} />

      <div className="flex items-center justify-between gap-3 mb-4">
        <h2 className="dsp text-sm font-bold text-text">You're enrolled 🎉</h2>

        <Badge variant={paymentStatus === "paid" || free ? "green" : "warning"}>
          {free ? "Free" : getPaymentLabel(paymentStatus)}
        </Badge>
      </div>

      <div className="mb-4">
        <div className="flex items-center justify-between text-xs mb-2">
          <span className="text-muted">Learning progress</span>
          <span className="font-semibold text-text">{progress}%</span>
        </div>

        <ProgressBar value={progress} max={100} height="sm" />
      </div>

      {mode === "installments" && (
        <div className="bg-background rounded-xl p-3 mb-4 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted">Installments paid</span>
            <span className="font-semibold text-text">
              {paidInstallments} of {planTotal}
            </span>
          </div>

          <ProgressBar value={paidInstallments} max={planTotal} height="sm" />

          <div className="flex justify-between text-xs pt-1">
            <span className="text-muted">Paid so far</span>
            <span className="font-semibold text-text">
              {formatNaira(paidAmount)}
            </span>
          </div>

          <div className="flex justify-between text-xs">
            <span className="text-muted">Remaining balance</span>
            <span className="font-semibold text-text">
              {formatNaira(remaining)}
            </span>
          </div>
        </div>
      )}

      <div className="bg-background rounded-xl p-3 mb-4">
        <p className="text-xs text-muted mb-1">Course access</p>

        <p className="text-sm font-semibold text-text">
          {hasFullAccess
            ? "Full course access"
            : `${access.unlockedStages || 0} of ${
                access.totalStages || 1
              } stages unlocked`}
        </p>

        {!hasFullAccess && (
          <p className="text-xs text-muted mt-1">
            Your next stage unlocks after your next installment is confirmed.
          </p>
        )}
      </div>

      {accessRevoked && (
        <div className="rounded-xl bg-red-500/10 border border-red-500/20 p-3 mb-4">
          <p className="text-sm font-semibold text-red-500">
            Course access is currently restricted.
          </p>

          <p className="text-xs text-muted mt-1">
            Please contact academy support for assistance.
          </p>
        </div>
      )}

      <div className="space-y-2">
        {canLearn && (
          <button
            onClick={onContinue}
            className="w-full bg-accent hover:bg-accent/90 text-white font-semibold py-3 rounded-xl text-sm transition"
          >
            {progress > 0 ? "Continue Learning →" : "Start Learning →"}
          </button>
        )}

        {needsNextPayment && !accessRevoked && (
          <button
            onClick={onPayNext}
            disabled={paying}
            className={`w-full font-semibold py-3 rounded-xl text-sm transition disabled:opacity-50 ${
              canLearn
                ? "border border-border text-text hover:border-accent hover:text-accent"
                : "bg-accent hover:bg-accent/90 text-white"
            }`}
          >
            {paying
              ? "Preparing payment..."
              : `Pay Next Installment — ${formatNaira(
                  nextInstallment?.amount || remaining,
                )}`}
          </button>
        )}
      </div>
    </section>
  );
}

// ------------------------------------------------------------
// CHECKOUT PANEL
// ------------------------------------------------------------

function CheckoutPanel({
  isFree,
  locked,
  lockedMode,
  pendingAmount,
  originalCoursePrice,
  currentCoursePrice,
  priceChanged,
  paymentMode,
  setPaymentMode,
  installmentEnabled,
  totalInstallments,
  interval,
  effectivePrice,
  couponCode,
  setCouponCode,
  paying,
  enrolling,
  dueNow,
  onPay,
  onFreeEnroll,
}) {
  if (isFree) {
    return (
      <section className="bg-surface border border-border rounded-2xl p-5">
        <StepsBar current={0} />

        <h2 className="dsp text-sm font-bold text-text mb-1">Start learning</h2>

        <p className="text-xs text-muted mb-4">
          This course is free. Enroll in one click.
        </p>

        <button
          onClick={onFreeEnroll}
          disabled={enrolling}
          className="w-full bg-accent hover:bg-accent/90 text-white font-semibold py-3 rounded-xl text-sm transition disabled:opacity-50"
        >
          {enrolling ? "Enrolling..." : "Enroll for Free"}
        </button>
      </section>
    );
  }

  const selectedMode = locked ? lockedMode : paymentMode;

  const perInstallment =
    totalInstallments > 0
      ? Math.round((effectivePrice / totalInstallments) * 100) / 100
      : effectivePrice;

  return (
    <section className="bg-surface border border-border rounded-2xl p-5">
      <StepsBar current={locked ? 1 : 0} />

      <h2 className="dsp text-sm font-bold text-text mb-1">
        {locked ? "Your payment is awaiting completion" : "Choose how to pay"}
      </h2>

      {locked ? (
        <div className="rounded-xl border border-yellow-500/20 bg-yellow-500/5 p-3 mb-4">
          <p className="text-xs font-semibold text-text">
            Existing payment checkout
          </p>

          <p className="text-xs text-muted mt-1">
            Continue the payment you already started. Your existing transaction
            is kept separate from the current advertised course price.
          </p>
        </div>
      ) : (
        <p className="text-xs text-muted mb-4">
          Choose your preferred payment method. Your enrollment and course
          access begin after payment is successfully confirmed.
        </p>
      )}

      <div className="space-y-3">
        {!locked && (
          <>
            <PlanOption
              selected={selectedMode === "full"}
              onSelect={() => setPaymentMode("full")}
              title="Pay in full"
              description="One payment. Unlock every stage instantly."
              amount={formatNaira(effectivePrice)}
            />

            {installmentEnabled && (
              <PlanOption
                selected={selectedMode === "installments"}
                onSelect={() => setPaymentMode("installments")}
                title="Pay in installments"
                description={`${totalInstallments} installments${
                  interval ? `, ${interval}` : ""
                }. Content unlocks as you pay.`}
                amount={formatNaira(perInstallment)}
                note="per installment"
              />
            )}
          </>
        )}

        {locked && (
          <div className="border border-accent/30 bg-accent/5 rounded-xl p-4">
            <p className="text-sm font-semibold text-text">
              {selectedMode === "installments"
                ? "Installment payment"
                : "Full payment"}
            </p>

            <p className="text-xs text-muted mt-1">
              {selectedMode === "installments"
                ? "Continue the installment transaction you previously started."
                : "Continue the full payment transaction you previously started."}
            </p>

            {selectedMode === "installments" && (
              <p className="text-xs text-muted mt-2">
                Your existing installment checkout will be continued. The
                current course price does not replace its saved payment amount.
              </p>
            )}
          </div>
        )}
      </div>

      {!locked && (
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
        </div>
      )}

      {locked && priceChanged && (
        <div className="rounded-xl border border-yellow-500/30 bg-yellow-500/5 p-3 mt-4">
          <p className="text-xs font-semibold text-text">
            The course price has changed
          </p>

          <div className="mt-3 space-y-2">
            <div className="flex items-center justify-between gap-3 text-xs">
              <span className="text-muted">
                Price when you started checkout
              </span>
              <span className="font-semibold text-text">
                {formatNaira(originalCoursePrice)}
              </span>
            </div>

            <div className="flex items-center justify-between gap-3 text-xs">
              <span className="text-muted">Current advertised price</span>
              <span className="font-semibold text-text">
                {formatNaira(currentCoursePrice)}
              </span>
            </div>
          </div>

          <p className="text-[11px] text-muted mt-3">
            The current advertised price is for new checkouts. Your existing
            payment is based on the saved checkout information shown below.
          </p>
        </div>
      )}

      <div className="mt-5 bg-background rounded-xl p-3">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-muted">
            {locked
              ? selectedMode === "installments"
                ? "Pending installment amount"
                : "Your original checkout amount"
              : "Pay today"}
          </span>

          <span className="text-lg font-bold text-text">
            {dueNow !== null && dueNow !== undefined
              ? formatNaira(dueNow)
              : "Not available"}
          </span>
        </div>

        {locked && pendingAmount === null && (
          <p className="text-[11px] text-muted mt-2">
            The saved amount is not available in the course information.
            Continue to your existing checkout to confirm the amount before
            completing payment.
          </p>
        )}

        {locked && pendingAmount !== null && (
          <p className="text-[11px] text-muted mt-2">
            This is the amount saved for your existing payment.
          </p>
        )}
      </div>

      <button
        onClick={onPay}
        disabled={paying || (locked && pendingAmount === null)}
        className="w-full mt-3 bg-accent hover:bg-accent/90 text-white font-semibold py-3 rounded-xl text-sm transition disabled:opacity-50"
      >
        {paying
          ? "Preparing secure payment..."
          : locked
            ? "Continue Existing Payment"
            : "Pay & Enroll"}
      </button>

      <p className="text-center text-[11px] text-muted mt-3">
        🔒 Secure payment by Paystack. Access is granted only after
        verification.
      </p>
    </section>
  );
}

// ------------------------------------------------------------
// PAGE
// ------------------------------------------------------------

export default function CourseDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [enrolling, setEnrolling] = useState(false);
  const [paying, setPaying] = useState(false);
  const [wishlisting, setWishlisting] = useState(false);

  const [paymentMode, setPaymentMode] = useState("full");
  const [couponCode, setCouponCode] = useState("");

  const [verifying, setVerifying] = useState(false);
  const [verifyFailed, setVerifyFailed] = useState(false);
  const [verifyRun, setVerifyRun] = useState(0);

  const paymentReference =
    searchParams.get("reference") || searchParams.get("trxref");

  // ----------------------------------------------------------
  // LOAD COURSE
  // ----------------------------------------------------------

  const fetchCourse = useCallback(async () => {
    const response = await getCourse(id);
    const result = getResponseData(response);

    setData(result);
    return result;
  }, [id]);

  useEffect(() => {
    let mounted = true;

    setLoading(true);

    getCourse(id)
      .then((response) => {
        if (mounted) setData(getResponseData(response));
      })
      .catch((error) => {
        if (mounted) {
          toast.error(error.response?.data?.message || "Course not found");
          setData(null);
        }
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [id]);

  const initialLoaded = !loading;

  // ----------------------------------------------------------
  // CONFIRM PAYMENT AFTER PAYSTACK REDIRECT
  // ----------------------------------------------------------

  useEffect(() => {
    if (!paymentReference || !initialLoaded) return undefined;

    let cancelled = false;

    const confirm = async () => {
      setVerifying(true);
      setVerifyFailed(false);

      for (
        let attempt = 0;
        attempt < VERIFY_ATTEMPTS && !cancelled;
        attempt++
      ) {
        try {
          // IMPORTANT:
          // This calls our authenticated backend endpoint.
          // The backend verifies the reference directly with Paystack,
          // checks the transaction and completes enrollment/access.
          await verifyPayment(paymentReference);

          if (cancelled) return;

          // Fetch the updated course/enrollment after backend verification.
          const result = await fetchCourse();

          if (cancelled) return;

          if (isPaidEnrollment(result?.enrollment, result?.course)) {
            toast.success("Payment confirmed. You're now enrolled!");

            setVerifying(false);
            setVerifyFailed(false);

            // Remove Paystack callback parameters from the URL.
            setSearchParams({}, { replace: true });

            return;
          }

          // Verification may have succeeded while the course response
          // is still being updated. Retry verification/refresh safely.
        } catch (error) {
          if (cancelled) return;

          // A failed verification attempt can be temporary:
          // Paystack may still be processing, or the network may fail.
          // The backend verification endpoint is responsible for
          // validating the reference and preventing duplicate fulfilment.
        }

        if (attempt < VERIFY_ATTEMPTS - 1) {
          await wait(VERIFY_DELAY_MS);
        }
      }

      if (!cancelled) {
        setVerifying(false);
        setVerifyFailed(true);
      }
    };

    confirm();

    return () => {
      cancelled = true;
    };
  }, [
    paymentReference,
    initialLoaded,
    verifyRun,
    fetchCourse,
    setSearchParams,
  ]);

  // ----------------------------------------------------------
  // DERIVED DATA
  // ----------------------------------------------------------

  const course = data?.course;
  const enrollment = data?.enrollment || null;
  const pendingPayment = getPendingPayment(data);

  const pendingAmount = getPendingAmount(pendingPayment, enrollment);

  const originalCoursePrice = getOriginalCoursePrice(
    pendingPayment,
    enrollment,
  );

  const thumbnailUrl = getCourseThumbnail(course);

  const effectivePrice = useMemo(() => getEffectivePrice(course), [course]);

  const isFree = isFreeCourse(course);

  const isEnrolled = isPaidEnrollment(enrollment, course);

  const hasPendingPayment =
    !isEnrolled &&
    (isPendingEnrollment(enrollment, course) ||
      pendingPayment?.status === "pending");

  const priceChanged =
    hasPendingPayment && hasDifferentPrice(originalCoursePrice, effectivePrice);

  const installmentEnabled = Boolean(
    course?.installments?.enabled && Number(course.installments.count) >= 2,
  );

  const totalInstallments = Number(course?.installments?.count || 0);

  const lockedMode = hasPendingPayment
    ? getPaymentMode(pendingPayment, enrollment)
    : null;

  const selectedMode = lockedMode || paymentMode;

  const perInstallment =
    totalInstallments > 0
      ? Math.round((effectivePrice / totalInstallments) * 100) / 100
      : effectivePrice;

  // A pending payment must use the saved transaction amount.
  const dueNow = hasPendingPayment
    ? pendingAmount
    : selectedMode === "full"
      ? effectivePrice
      : perInstallment;

  // ----------------------------------------------------------
  // ACTIONS
  // ----------------------------------------------------------

  const handleFreeEnrollment = async () => {
    if (!isFree || enrolling) return;

    setEnrolling(true);

    try {
      await enrollCourse(id);
      toast.success("You're enrolled!");
      await fetchCourse();
    } catch (error) {
      toast.error(error.response?.data?.message || "Free enrollment failed.");
    } finally {
      setEnrolling(false);
    }
  };

  const handlePayment = async () => {
    if (paying || isFree || enrollment?.courseAccess?.accessRevoked) return;

    const mode = hasPendingPayment
      ? lockedMode || "full"
      : isEnrolled
        ? enrollment?.paymentMode || "full"
        : paymentMode;

    if (
      mode === "installments" &&
      !installmentEnabled &&
      !enrollment &&
      !hasPendingPayment
    ) {
      toast.error("Installment payment is unavailable.");
      return;
    }

    setPaying(true);

    try {
      const payload = { paymentMode: mode };

      if (!enrollment && !hasPendingPayment && couponCode.trim()) {
        payload.couponCode = couponCode.trim().toUpperCase();
      }

      const response = await initializeCoursePayment(id, payload);
      const payment = getResponseData(response);

      if (!payment.authorizationUrl) {
        throw new Error("Payment authorization URL was not returned.");
      }

      toast.success(
        hasPendingPayment
          ? "Opening your existing checkout..."
          : "Redirecting to secure payment...",
      );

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

  const handleWishlist = async () => {
    if (wishlisting) return;

    setWishlisting(true);

    try {
      await addToWishlist(id);
      toast.success("Added to your wishlist.");
    } catch (error) {
      toast.error(
        error.response?.data?.message || "Could not add course to wishlist.",
      );
    } finally {
      setWishlisting(false);
    }
  };

  const handleContinue = () => {
    if (course?.firstLesson) {
      navigate(`/student/courses/${id}/lesson/${course.firstLesson}`);
      return;
    }

    navigate(`/student/courses/${id}`);
  };

  // ----------------------------------------------------------
  // LOADING / NOT FOUND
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

  const instructorName = [
    course.instructor?.firstName,
    course.instructor?.lastName,
  ]
    .filter(Boolean)
    .join(" ");

  // ----------------------------------------------------------
  // RENDER
  // ----------------------------------------------------------

  return (
    <div className="space-y-5 fi">
      <button
        onClick={() => navigate("/student/courses")}
        className="text-xs text-muted hover:text-text transition"
      >
        ← Back to courses
      </button>

      {verifying && (
        <div className="rounded-2xl border border-accent/30 bg-accent/5 p-4 flex items-center gap-3">
          <span className="w-4 h-4 rounded-full border-2 border-accent border-t-transparent animate-spin shrink-0" />

          <div>
            <p className="text-sm font-semibold text-text">
              Confirming your payment...
            </p>

            <p className="text-xs text-muted mt-0.5">
              Please keep this page open. Your enrollment will appear after
              payment confirmation.
            </p>
          </div>
        </div>
      )}

      {verifyFailed && !isEnrolled && (
        <div className="rounded-2xl border border-yellow-500/30 bg-yellow-500/5 p-4">
          <p className="text-sm font-semibold text-text">
            Your payment has not been confirmed yet.
          </p>

          <p className="text-xs text-muted mt-1">
            If you completed payment, you can check again. If the issue
            continues, contact academy support with your payment reference.
          </p>

          <button
            onClick={() => setVerifyRun((value) => value + 1)}
            className="mt-3 text-xs font-semibold text-accent"
          >
            Check payment again
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
        {/* COURSE OVERVIEW */}

        <section className="lg:col-span-2 bg-surface border border-border rounded-2xl overflow-hidden">
          <div className="h-44 sm:h-60 bg-accentDim relative flex items-center justify-center">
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
                {isFree ? "Free course" : formatNaira(effectivePrice)}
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

              {isEnrolled && <Badge variant="green">Enrolled</Badge>}

              {hasPendingPayment && (
                <Badge variant="warning">Payment pending</Badge>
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

                    <p className="text-[11px] text-muted mt-1">
                      Current advertised course price
                    </p>

                    {isDiscountActive(course) && (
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

            {hasPendingPayment && priceChanged && (
              <div className="mt-4 rounded-xl border border-yellow-500/30 bg-yellow-500/5 p-3">
                <p className="text-xs font-semibold text-text">
                  This course's advertised price has changed.
                </p>

                <div className="mt-2 space-y-2">
                  <div className="flex items-center justify-between gap-3 text-xs">
                    <span className="text-muted">
                      Price when you started checkout
                    </span>
                    <span className="font-semibold text-text">
                      {formatNaira(originalCoursePrice)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-3 text-xs">
                    <span className="text-muted">Current advertised price</span>
                    <span className="font-semibold text-text">
                      {formatNaira(effectivePrice)}
                    </span>
                  </div>
                </div>

                <p className="text-[11px] text-muted mt-2">
                  Your existing pending payment is shown separately. The current
                  advertised price is the price for new checkouts.
                </p>
              </div>
            )}
          </div>
        </section>

        {/* ACTION PANEL */}

        <aside className="lg:col-span-1 lg:row-span-2 lg:sticky lg:top-4">
          {isEnrolled ? (
            <EnrolledPanel
              enrollment={enrollment}
              course={course}
              effectivePrice={effectivePrice}
              totalInstallments={totalInstallments}
              paying={paying}
              onPayNext={handlePayment}
              onContinue={handleContinue}
            />
          ) : (
            <CheckoutPanel
              isFree={isFree}
              locked={hasPendingPayment}
              lockedMode={lockedMode}
              pendingAmount={pendingAmount}
              originalCoursePrice={originalCoursePrice}
              currentCoursePrice={effectivePrice}
              priceChanged={priceChanged}
              paymentMode={paymentMode}
              setPaymentMode={setPaymentMode}
              installmentEnabled={installmentEnabled}
              totalInstallments={totalInstallments}
              interval={course.installments?.interval}
              effectivePrice={effectivePrice}
              couponCode={couponCode}
              setCouponCode={setCouponCode}
              paying={paying || verifying}
              enrolling={enrolling}
              dueNow={dueNow}
              onPay={handlePayment}
              onFreeEnroll={handleFreeEnrollment}
            />
          )}
        </aside>

        {/* INSTRUCTOR + REVIEWS */}

        <div className="lg:col-span-2 space-y-5">
          <section className="bg-surface border border-border rounded-2xl p-4">
            <h2 className="dsp text-sm font-bold text-text mb-3">Instructor</h2>

            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-accentDim flex items-center justify-center text-base shrink-0">
                👨‍🏫
              </div>

              <div>
                <p className="text-sm font-semibold text-text">
                  {instructorName || "Academy instructor"}
                </p>

                {course.instructor?.headline && (
                  <p className="text-xs text-muted">
                    {course.instructor.headline}
                  </p>
                )}
              </div>
            </div>
          </section>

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
      </div>
    </div>
  );
}
