// Fitness calculations shared by the client routes (fitnessRoutes) and the coach routes
// (coachRoutes), so a client and their coach always see the same numbers.

const ACTIVITY_FACTORS = {
    sedentary: 1.2,
    light: 1.375,
    moderate: 1.55,
    active: 1.725,
    very: 1.9
};

const GOAL_DELTAS = { lose: -500, build: 300, maintain: 0, endurance: 200 };

const toKg = (weight, unit) => unit === 'metric' ? Number(weight) : Number(weight) * 0.453592;
const toCm = (height, unit) => unit === 'metric' ? Number(height) : Number(height) * 2.54;

const pad = (n) => String(n).padStart(2, '0');
// Format a Date as a LOCAL "YYYY-MM-DD" (matches the calendar the user sees)
const toLocalISO = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayStr = () => toLocalISO(new Date());
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return toLocalISO(d); };
const round1 = (n) => Math.round((Number(n) || 0) * 10) / 10;

// Mifflin-St Jeor estimate of daily calories, adjusted for activity and goal
function computeCalorieTarget(user) {
    if (!user.height || !user.currentWeight || !user.gender || !user.age) return null;
    const kg = toKg(user.currentWeight, user.unit);
    const cm = toCm(user.height, user.unit);
    const base = (10 * kg) + (6.25 * cm) - (5 * Number(user.age)) + (user.gender === 'male' ? 5 : -161);
    const factor = ACTIVITY_FACTORS[user.activityLevel] || 1.55;
    const delta = GOAL_DELTAS[user.goalType] || 0;
    return Math.round(base * factor + delta);
}

/**
 * Streaks from the set of dates ("YYYY-MM-DD") with anything logged.
 * The current streak stays alive through today until the day ends.
 */
function streakFromDates(active, today = todayStr()) {
    let cursor = active.has(today) ? today : addDays(today, -1);
    let current = 0;
    while (active.has(cursor)) { current++; cursor = addDays(cursor, -1); }

    const dates = [...active].sort();
    let best = 0, run = 0;
    dates.forEach((date, i) => {
        run = (i > 0 && date === addDays(dates[i - 1], 1)) ? run + 1 : 1;
        if (run > best) best = run;
    });
    return { current, best, activeDays: dates.length };
}

/** Best estimated 1-rep max per exercise (Epley), from workouts with a load and reps. */
function prsFromWorkouts(workouts) {
    const best = {};
    workouts.forEach(w => {
        if (!w.load || !w.reps) return;
        const e1rm = Number(w.load) * (1 + Number(w.reps) / 30);
        if (!best[w.type] || e1rm > best[w.type].e1rm) {
            best[w.type] = { exercise: w.type, load: Number(w.load), reps: Number(w.reps), sets: w.sets, e1rm: round1(e1rm), date: w.date };
        }
    });
    return Object.values(best).sort((a, b) => b.e1rm - a.e1rm);
}

module.exports = { computeCalorieTarget, streakFromDates, prsFromWorkouts, toLocalISO, todayStr, addDays, round1 };
