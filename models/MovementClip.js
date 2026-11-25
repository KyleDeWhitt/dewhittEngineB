const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

// A form-check clip a client sends to their coach. The raw video never leaves the
// client's phone: we keep only the body-tracking data (pose landmarks per frame),
// a summary computed from it, and up to two small still frames with the face blurred.
const MovementClip = sequelize.define('MovementClip', {
    id: {
        type: DataTypes.INTEGER,
        primaryKey: true,
        autoIncrement: true
    },
    userId: {
        type: DataTypes.INTEGER,
        allowNull: false
    },
    exercise: {
        type: DataTypes.STRING(80),
        allowNull: false
    },
    // Camera angle the client filmed from: 'side' or 'front'
    view: {
        type: DataTypes.STRING(8),
        allowNull: false,
        defaultValue: 'side'
    },
    date: {
        type: DataTypes.DATEONLY,
        allowNull: false
    },
    durationSec: {
        type: DataTypes.FLOAT,
        allowNull: false,
        defaultValue: 0
    },
    // JSON: { fps, width, height, model, frames: [[t, x0,y0,v0, x1,y1,v1, ...] | [t]] }
    // Coordinates are 0-1000 integers of the video frame; [t] alone = no body found.
    poseData: {
        type: DataTypes.TEXT('long'),
        allowNull: false
    },
    // JSON summary (reps, angles, observations) so lists don't have to parse poseData
    metrics: {
        type: DataTypes.TEXT,
        allowNull: true
    },
    // JSON array of up to 2 { label, t, src } where src is a small JPEG data URL
    stills: {
        type: DataTypes.TEXT('medium'),
        allowNull: true
    },
    clientNote: {
        type: DataTypes.STRING(1000),
        allowNull: true
    },
    coachNote: {
        type: DataTypes.TEXT,
        allowNull: true
    },
    status: {
        type: DataTypes.ENUM('new', 'reviewed'),
        defaultValue: 'new'
    },
    reviewedAt: {
        type: DataTypes.DATE,
        allowNull: true
    }
});

module.exports = MovementClip;
