import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

import {
  getEnrolledCourses,
  browseCourses,
} from "../../../services/student/courseService";

import SearchBar from "../../../components/common/SearchBar";
import Tabs from "../../../components/common/Tabs";
import ProgressBar from "../../../components/common/ProgressBar";
import EmptyState from "../../../components/common/EmptyState";
import { SkeletonCard } from "../../../components/common/Skeleton";

// ------------------------------------------------------------
// HELPERS
// ------------------------------------------------------------

const formatNaira = (amount) =>
  `₦${Number(amount || 0).toLocaleString("en-NG", {
    maximumFractionDigits: 2,
  })}`;

const getResponseData = (response) =>
  response?.data?.data ?? response?.data ?? {};

const normalizeCourses = (data) => {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.data)) return data.data;
  if (Array.isArray(data?.courses)) return data.courses;
  if (Array.isArray(data?.enrollments)) return data.enrollments;
  return [];
};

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

const getPaymentLabel = (status) => {
  const labels = {
    unpaid: "Unpaid",
    partially_paid: "Partially paid",
    paid: "Fully paid",
    partially_refunded: "Partially refunded",
    refunded: "Refunded",
  };

  return labels[status] || "Payment information unavailable";
};

// ------------------------------------------------------------
// COMPONENT
// ------------------------------------------------------------

export default function MyCourses() {
  const navigate = useNavigate();

  const [tab, setTab] = useState("enrolled");
  const [courses, setCourses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");

  // ----------------------------------------------------------
  // FETCH COURSES
  // ----------------------------------------------------------

  useEffect(() => {
    let mounted = true;

    const fetchCourses = async () => {
      setLoading(true);

      try {
        const response =
          tab === "enrolled"
            ? await getEnrolledCourses()
            : await browseCourses({
                search: search.trim(),
              });

        if (!mounted) return;

        const result = normalizeCourses(getResponseData(response));

        setCourses(result);
      } catch (error) {
        if (!mounted) return;

        setCourses([]);

        console.error(
          "Could not load courses:",
          error.response?.data?.message || error.message,
        );
      } finally {
        if (mounted) {
          setLoading(false);
        }
      }
    };

    fetchCourses();

    return () => {
      mounted = false;
    };
  }, [tab, search]);

  // ----------------------------------------------------------
  // FILTER ENROLLED COURSES
  // ----------------------------------------------------------

  const visibleCourses = useMemo(() => {
    if (tab !== "enrolled" || !search.trim()) {
      return courses;
    }

    const query = search.trim().toLowerCase();

    return courses.filter((item) => {
      const course = item.course || item;

      return (
        course.title?.toLowerCase().includes(query) ||
        course.instructor?.firstName?.toLowerCase().includes(query) ||
        course.instructor?.lastName?.toLowerCase().includes(query)
      );
    });
  }, [courses, search, tab]);

  // ----------------------------------------------------------
  // NAVIGATION
  // ----------------------------------------------------------

  const openCourse = (course) => {
    if (!course?._id) return;

    navigate(`/student/courses/${course._id}`);
  };

  // ----------------------------------------------------------
  // RENDER
  // ----------------------------------------------------------

  return (
    <div className="space-y-5 fi">
      {/* HEADER */}

      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="dsp text-xl font-bold text-text">My Courses</h1>

          <p className="text-xs text-muted mt-1">
            Manage your learning and course access.
          </p>
        </div>

        <button
          onClick={() => {
            setSearch("");
            setTab("browse");
          }}
          className="bg-accent hover:bg-accent/90 text-white text-xs font-semibold px-4 py-2.5 rounded-xl transition"
        >
          + Explore Courses
        </button>
      </div>

      {/* TABS */}

      <Tabs
        tabs={[
          {
            key: "enrolled",
            label: "Enrolled",
            icon: "📚",
          },
          {
            key: "browse",
            label: "Browse All",
            icon: "🔍",
          },
        ]}
        active={tab}
        onChange={setTab}
      />

      {/* SEARCH */}

      <SearchBar onSearch={setSearch} placeholder="Search courses..." />

      {/* LOADING */}

      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {[...Array(6)].map((_, index) => (
            <SkeletonCard key={index} />
          ))}
        </div>
      ) : visibleCourses.length === 0 ? (
        <EmptyState
          icon="📚"
          title={search.trim() ? "No courses found" : "No courses available"}
          message={
            tab === "enrolled"
              ? "You haven't enrolled in any courses yet. Explore the academy to find a course to start learning."
              : "No courses match your search."
          }
          action={() => {
            setSearch("");
            setTab("browse");
          }}
          actionLabel="Browse Courses"
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {visibleCourses.map((item) => {
            const course = item.course || item;

            const enrollment = item.course ? item : item.enrollment || null;

            const thumbnailUrl = getCourseThumbnail(course);

            const progress = Number(enrollment?.progress || 0);

            const paymentStatus = enrollment?.paymentStatus;

            const installmentPlan = enrollment?.installmentPlan;

            const paidInstallments = Number(
              installmentPlan?.paidInstallments || 0,
            );

            const totalInstallments = Number(
              installmentPlan?.totalInstallments || 0,
            );

            const paidAmount = Number(installmentPlan?.paidAmount || 0);

            const remainingAmount = Number(
              installmentPlan?.remainingAmount ??
                enrollment?.priceSnapshot?.finalPrice ??
                0,
            );

            const access = enrollment?.courseAccess || {};

            const isFullyPaid =
              paymentStatus === "paid" || access.hasFullAccess;

            const isFree =
              enrollment?.paymentMode === "free" ||
              course.isFree ||
              Number(course.price) === 0;

            const needsPayment =
              tab === "enrolled" &&
              !isFree &&
              !isFullyPaid &&
              ["unpaid", "partially_paid"].includes(paymentStatus);

            const price = getEffectivePrice(course);

            return (
              <article
                key={enrollment?._id || course._id}
                className="bg-surface border border-border rounded-2xl overflow-hidden hover:border-accent/40 transition"
              >
                {/* COURSE IMAGE */}

                <button
                  type="button"
                  onClick={() => openCourse(course)}
                  className="w-full h-36 bg-accentDim flex items-center justify-center overflow-hidden"
                >
                  {thumbnailUrl ? (
                    <img
                      src={thumbnailUrl}
                      alt={course.title}
                      className="w-full h-full object-cover"
                      loading="lazy"
                    />
                  ) : (
                    <span className="text-5xl">📚</span>
                  )}
                </button>

                <div className="p-4">
                  {/* TITLE */}

                  <button
                    type="button"
                    onClick={() => openCourse(course)}
                    className="text-left w-full"
                  >
                    <p className="text-sm font-semibold text-text mb-1 line-clamp-2 hover:text-accent transition">
                      {course.title}
                    </p>
                  </button>

                  <p className="text-xs text-muted mb-3">
                    {course.instructor?.firstName} {course.instructor?.lastName}
                  </p>

                  {/* ENROLLED COURSE DETAILS */}

                  {tab === "enrolled" ? (
                    <div className="space-y-3">
                      {/* PAYMENT STATUS */}

                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-muted">Payment</span>

                        <span
                          className={`text-xs font-semibold ${
                            paymentStatus === "paid"
                              ? "text-green-500"
                              : paymentStatus === "partially_paid"
                                ? "text-accent"
                                : "text-muted"
                          }`}
                        >
                          {isFree ? "Free" : getPaymentLabel(paymentStatus)}
                        </span>
                      </div>

                      {/* INSTALLMENT INFORMATION */}

                      {enrollment?.paymentMode === "installments" && (
                        <div className="bg-background rounded-xl p-3 space-y-2">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-muted">Installments</span>

                            <span className="font-semibold text-text">
                              {paidInstallments} / {totalInstallments}
                            </span>
                          </div>

                          <ProgressBar
                            value={paidInstallments}
                            max={totalInstallments || 1}
                            height="sm"
                          />

                          <div className="flex justify-between text-xs">
                            <span className="text-muted">Paid</span>

                            <span className="font-semibold text-text">
                              {formatNaira(paidAmount)}
                            </span>
                          </div>

                          <div className="flex justify-between text-xs">
                            <span className="text-muted">Remaining</span>

                            <span className="font-semibold text-text">
                              {formatNaira(remainingAmount)}
                            </span>
                          </div>
                        </div>
                      )}

                      {/* ACCESS STAGES */}

                      {access.totalStages > 0 && (
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-muted">
                            Course stages unlocked
                          </span>

                          <span className="font-semibold text-text">
                            {access.unlockedStages || 0} / {access.totalStages}
                          </span>
                        </div>
                      )}

                      {/* LEARNING PROGRESS */}

                      <div>
                        <div className="flex items-center justify-between text-xs mb-2">
                          <span className="text-muted">Learning progress</span>

                          <span className="font-semibold text-text">
                            {progress}%
                          </span>
                        </div>

                        <ProgressBar value={progress} max={100} height="sm" />
                      </div>

                      {/* ACTION */}

                      <button
                        type="button"
                        onClick={() => openCourse(course)}
                        className={`w-full py-2.5 rounded-xl text-xs font-semibold transition ${
                          needsPayment
                            ? "bg-accent text-white hover:bg-accent/90"
                            : "border border-border text-text hover:border-accent hover:text-accent"
                        }`}
                      >
                        {needsPayment
                          ? "View Payment / Continue"
                          : "Open Course"}
                      </button>
                    </div>
                  ) : (
                    /* BROWSE COURSE DETAILS */

                    <div className="flex items-center justify-between">
                      <span className="text-xs text-yellow">
                        ★ {course.averageRating || "New"}
                      </span>

                      <span className="text-xs text-accent font-semibold">
                        {course.isFree || price <= 0
                          ? "Free"
                          : formatNaira(price)}
                      </span>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
