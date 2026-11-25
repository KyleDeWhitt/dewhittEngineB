// Coach views of DeWhitt Fit clients. Mounted at /api/coach. Coach = user with role 'admin'.
// Clients = non-admin users who signed up through DeWhitt Fit or have logged anything in it.
const express = require('express');
const router = express.Router();
const { Op } = require('sequelize');
const { protect } = require('../middleware/auth');
const User = require('../models/User');
const WorkoutLog = require('../models/WorkoutLog');
const DailyLog = require('../models/DailyLog');
const FoodLog = require('../models/FoodLog');
const MovementClip = require('../models/MovementClip');
const { computeCalorieTarget, streakFromDates, prsFromWorkouts, todayStr, addDays, round1 } = require('../lib/fitnessStats');

const coachOnly = (req, res, next) => {
    if (req.user && req.user.role === 'admin') return next();
    return res.status(403).json({ message: 'Coach access only.' });
};
router.use(protect, coachOnly);

const PROFILE_ATTRS = ['id', 'first_name', 'last_name', 'email', 'createdAt', 'signupApp', 'height', 'currentWeight',
    'goalWeight', 'startWeight', 'unit', 'gender', 'age', 'activityLevel', 'goalType'];

const profileOf = (u) => ({
    id: u.id,
    firstName: u.first_name,
    lastName: u.last_name,
    email: u.email,
    joined: u.createdAt,
    goalType: u.goalType,
    unit: u.unit,
    height: u.height,
    age: u.age,
    gender: u.gender,
    activityLevel: u.activityLevel,
    currentWeight: u.currentWeight,
    startWeight: u.startWeight,
    goalWeight: u.goalWeight,
    calorieTarget: computeCalorieTarget(u),
});

const parse = (s, fallback) => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };

// --- GET /api/coach/clients: everyone, with activity at a glance ---
router.get('/clients', async (req, res) => {
    try {
        const today = todayStr();
        const weekStart = addDays(today, -6);
        const [users, daily, workouts, foods, clips] = await Promise.all([
            User.findAll({ where: { role: { [Op.ne]: 'admin' } }, attributes: PROFILE_ATTRS }),
            DailyLog.findAll({ attributes: ['userId', 'date', 'caloriesConsumed'] }),
            WorkoutLog.findAll({ attributes: ['userId', 'date'] }),
            FoodLog.findAll({ attributes: ['userId', 'date'] }),
            MovementClip.findAll({ attributes: ['userId', 'status'] }),
        ]);

        const per = {};
        const of = (id) => (per[id] = per[id] || { active: new Set(), workouts7: 0, kcal7: [], clipsNew: 0, clipsTotal: 0 });
        daily.forEach(d => {
            of(d.userId).active.add(d.date);
            if (d.date >= weekStart && d.date <= today && Number(d.caloriesConsumed) > 0) of(d.userId).kcal7.push(Number(d.caloriesConsumed));
        });
        workouts.forEach(w => {
            of(w.userId).active.add(w.date);
            if (w.date >= weekStart && w.date <= today) of(w.userId).workouts7++;
        });
        foods.forEach(f => of(f.userId).active.add(f.date));
        clips.forEach(c => { const p = of(c.userId); p.clipsTotal++; if (c.status === 'new') p.clipsNew++; });

        const clients = users
            .filter(u => u.signupApp === 'fit' || per[u.id])
            .map(u => {
                const p = per[u.id] || of(u.id);
                const dates = [...p.active].sort();
                const streak = streakFromDates(p.active, today);
                return {
                    ...profileOf(u),
                    lastActive: dates.length ? dates[dates.length - 1] : null,
                    streak: streak.current,
                    bestStreak: streak.best,
                    daysLogged7: dates.filter(d => d >= weekStart && d <= today).length,
                    workouts7: p.workouts7,
                    avgCalories7: p.kcal7.length ? Math.round(p.kcal7.reduce((a, b) => a + b, 0) / p.kcal7.length) : null,
                    clipsNew: p.clipsNew,
                    clipsTotal: p.clipsTotal,
                };
            })
            .sort((a, b) => (b.clipsNew - a.clipsNew) || String(b.lastActive || '').localeCompare(String(a.lastActive || '')));

        res.json({ success: true, today, clients });
    } catch (err) {
        console.error('Coach clients error:', err);
        res.status(500).json({ message: 'Failed to load clients.' });
    }
});

// --- GET /api/coach/clients/:id?days=14: one client's journal, records and form checks ---
router.get('/clients/:id', async (req, res) => {
    try {
        const user = await User.findByPk(req.params.id, { attributes: [...PROFILE_ATTRS, 'role'] });
        if (!user || user.role === 'admin') return res.status(404).json({ message: 'Client not found.' });

        const days = Math.min(90, Math.max(7, Number(req.query.days) || 14));
        const today = todayStr();
        const start = addDays(today, -(days - 1));
        const inRange = { [Op.between]: [start, today] };
        const userId = user.id;

        const [daily, workouts, foods, allDaily, allWorkouts, allFoods, clips] = await Promise.all([
            DailyLog.findAll({ where: { userId, date: inRange } }),
            WorkoutLog.findAll({ where: { userId, date: inRange }, order: [['date', 'DESC'], ['id', 'ASC']] }),
            FoodLog.findAll({ where: { userId, date: inRange }, order: [['id', 'ASC']] }),
            DailyLog.findAll({ where: { userId }, attributes: ['date', 'weight'] }),
            WorkoutLog.findAll({ where: { userId }, order: [['date', 'ASC']] }),
            FoodLog.findAll({ where: { userId }, attributes: ['date'] }),
            MovementClip.findAll({ where: { userId }, attributes: { exclude: ['poseData', 'stills'] }, order: [['createdAt', 'DESC']] }),
        ]);

        const byDate = {};
        const day = (date) => (byDate[date] = byDate[date] || { date, workouts: [], foods: [], calories: 0, protein: 0, carbs: 0, fat: 0, water: 0, sleep: 0, notes: '', weight: null });
        daily.forEach(d => Object.assign(day(d.date), {
            calories: Number(d.caloriesConsumed) || 0, protein: round1(d.protein), carbs: round1(d.carbs), fat: round1(d.fat),
            water: d.waterGlasses || 0, sleep: Number(d.sleepHours) || 0, notes: d.notes || '', weight: d.weight != null ? Number(d.weight) : null,
        }));
        workouts.forEach(w => day(w.date).workouts.push({
            type: w.type, sets: w.sets, reps: w.reps, load: w.load, durationMinutes: w.durationMinutes, caloriesBurned: w.caloriesBurned,
        }));
        foods.forEach(f => day(f.date).foods.push({
            name: f.name, serving: f.serving, calories: Math.round(Number(f.calories) || 0), protein: round1(f.protein), carbs: round1(f.carbs), fat: round1(f.fat),
        }));
        const journal = Object.values(byDate)
            .map(d => ({ ...d, burned: d.workouts.reduce((s, w) => s + (Number(w.caloriesBurned) || 0), 0) }))
            .sort((a, b) => b.date.localeCompare(a.date));

        const active = new Set([...allDaily, ...allWorkouts, ...allFoods].map(r => r.date).filter(Boolean));
        // Same rule as the client list: only DeWhitt Fit users, not website-only customers
        if (user.signupApp !== 'fit' && active.size === 0 && clips.length === 0) {
            return res.status(404).json({ message: 'Client not found.' });
        }
        const weights = allDaily.filter(d => d.weight != null).map(d => ({ date: d.date, weight: Number(d.weight) })).sort((a, b) => a.date.localeCompare(b.date));

        res.json({
            success: true,
            today,
            range: { start, end: today, days },
            client: profileOf(user),
            streak: streakFromDates(active, today),
            journal,
            prs: prsFromWorkouts(allWorkouts),
            weights,
            clips: clips.map(c => ({
                id: c.id, exercise: c.exercise, view: c.view, date: c.date, status: c.status,
                metrics: parse(c.metrics, null), clientNote: c.clientNote, coachNote: c.coachNote, reviewedAt: c.reviewedAt, createdAt: c.createdAt,
            })),
        });
    } catch (err) {
        console.error('Coach client detail error:', err);
        res.status(500).json({ message: 'Failed to load client.' });
    }
});

module.exports = router;
