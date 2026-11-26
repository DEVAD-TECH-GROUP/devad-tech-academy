
import Streak from "../models/gamification/Streak.js";

const TIME_ZONE = "Africa/Lagos";

const getLagosDateKey = (date = new Date()) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value])
  );

  return `${values.year}-${values.month}-${values.day}`;
};

// Store each Lagos calendar day as UTC midnight.
// This gives every activity on the same Lagos day one canonical date.
const dateFromKey = (key) => new Date(`${key}T00:00:00.000Z`);

const getDayDifference = (firstKey, secondKey) => {
  const first = dateFromKey(firstKey);
  const second = dateFromKey(secondKey);

  return Math.round(
    (second.getTime() - first.getTime()) / 86400000
  );
};

const createActivityEntry = (date) => ({
  date,
  minutesLearned: 0,
  lessonsCompleted: 1,
  goalMet: false,
});


// ============================================================
// RECORD LEARNING ACTIVITY
// ============================================================

const recordLearningActivity = async ({
  studentId,
  minutesLearned = 0,
}) => {
  if (!studentId) {
    throw new Error("Student ID is required");
  }

  const todayKey = getLagosDateKey();
  const today = dateFromKey(todayKey);

  const minutes = Number(minutesLearned);

  if (!Number.isFinite(minutes) || minutes < 0) {
    throw new Error("Invalid learning minutes");
  }

  // Retry protects against two requests attempting to update
  // the same student's streak at approximately the same time.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let streak = await Streak.findOne({ student: studentId });

    // First recorded activity.
    if (!streak) {
      try {
        return await Streak.create({
          student: studentId,
          currentStreak: 1,
          longestStreak: 1,
          activityLog: [
            {
              ...createActivityEntry(today),
              minutesLearned: minutes,
            },
          ],
          lastActiveDate: today,
          streakStartDate: today,
          totalActiveDays: 1,
        });
      } catch (error) {
        // Another request may have created the record.
        if (error.code === 11000) continue;
        throw error;
      }
    }

    const lastActiveKey = streak.lastActiveDate
      ? streak.lastActiveDate.toISOString().slice(0, 10)
      : null;

    // Already active today: update today's entry without
    // increasing the streak or total active-day count.
    if (lastActiveKey === todayKey) {
      const existingEntry = streak.activityLog.find(
        (entry) =>
          entry.date.toISOString().slice(0, 10) === todayKey
      );

      if (existingEntry) {
        const result = await Streak.updateOne(
          {
            _id: streak._id,
            "activityLog.date": today,
          },
          {
            $inc: {
              "activityLog.$.lessonsCompleted": 1,
              "activityLog.$.minutesLearned": minutes,
            },
          }
        );

        if (result.modifiedCount > 0) {
          return Streak.findById(streak._id);
        }

        continue;
      }

      // Repair older records that have lastActiveDate but no
      // matching activityLog entry for that date.
      const result = await Streak.updateOne(
        {
          _id: streak._id,
          lastActiveDate: streak.lastActiveDate,
          "activityLog.date": { $ne: today },
        },
        {
          $push: {
            activityLog: {
              ...createActivityEntry(today),
              minutesLearned: minutes,
            },
          },
        }
      );

      if (result.modifiedCount > 0) {
        return Streak.findById(streak._id);
      }

      continue;
    }

    const daysSinceLastActivity = lastActiveKey
      ? getDayDifference(lastActiveKey, todayKey)
      : null;

    const isConsecutiveDay = daysSinceLastActivity === 1;

    const newCurrentStreak = isConsecutiveDay
      ? streak.currentStreak + 1
      : 1;

    const newLongestStreak = Math.max(
      streak.longestStreak,
      newCurrentStreak
    );

    const updateFilter = {
      _id: streak._id,
      lastActiveDate: streak.lastActiveDate,
    };

    // Start a new streak after a gap, or preserve the existing
    // start date when activity is on consecutive days.
    const update = {
      $set: {
        currentStreak: newCurrentStreak,
        longestStreak: newLongestStreak,
        lastActiveDate: today,
        ...(isConsecutiveDay
          ? {}
          : { streakStartDate: today }),
      },
      $inc: {
        totalActiveDays: 1,
      },
      $push: {
        activityLog: {
          ...createActivityEntry(today),
          minutesLearned: minutes,
        },
      },
    };

    const result = await Streak.updateOne(
      updateFilter,
      update
    );

    if (result.modifiedCount > 0) {
      return Streak.findById(streak._id);
    }
  }

  throw new Error(
    "Could not record learning activity. Please try again."
  );
};

export default recordLearningActivity;
