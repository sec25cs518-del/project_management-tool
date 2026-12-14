const express = require("express");
const path = require("path");
const Database = require("better-sqlite3");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

const app = express();
const db = new Database("projectflow.db");

const PORT = 3000;
const SECRET = process.env.JWT_SECRET || "projectflow-demo-secret";

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT,
    owner_id INTEGER,
    FOREIGN KEY(owner_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS members (
    project_id INTEGER,
    user_id INTEGER,
    PRIMARY KEY(project_id, user_id),
    FOREIGN KEY(project_id) REFERENCES projects(id),
    FOREIGN KEY(user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER,
    title TEXT NOT NULL,
    description TEXT,
    status TEXT DEFAULT 'To do',
    priority TEXT DEFAULT 'Medium',
    due_date TEXT,
    assignee_id INTEGER,
    FOREIGN KEY(project_id) REFERENCES projects(id),
    FOREIGN KEY(assignee_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id INTEGER,
    user_id INTEGER,
    message TEXT NOT NULL,
    FOREIGN KEY(task_id) REFERENCES tasks(id),
    FOREIGN KEY(user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER,
    user_id INTEGER,
    message TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(project_id) REFERENCES projects(id),
    FOREIGN KEY(user_id) REFERENCES users(id)
);
`);

function authenticate(req, res, next) {
    const token = req.headers.authorization?.split(" ")[1];

    if (!token) {
        return res.status(401).json({
            error: "Please login first"
        });
    }

    try {
        req.user = jwt.verify(token, SECRET);
        next();
    } catch {
        res.status(401).json({
            error: "Invalid login session"
        });
    }
}

function isMember(projectId, userId) {
    return !!db.prepare(
        "SELECT 1 FROM members WHERE project_id=? AND user_id=?"
    ).get(projectId, userId);
}

function addActivity(projectId, userId, message) {
    db.prepare(
        "INSERT INTO activity(project_id,user_id,message) VALUES(?,?,?)"
    ).run(projectId, userId, message);
}

// USER REGISTRATION
app.post("/api/register", (req, res) => {
    const { name, email, password } = req.body;

    if (!name || !email || !password || password.length < 6) {
        return res.status(400).json({
            error: "Enter valid details. Password needs at least 6 characters."
        });
    }

    try {
        const hashedPassword = bcrypt.hashSync(password, 10);

        const result = db.prepare(
            "INSERT INTO users(name,email,password) VALUES(?,?,?)"
        ).run(name, email.toLowerCase(), hashedPassword);

        const user = {
            id: Number(result.lastInsertRowid),
            name,
            email: email.toLowerCase()
        };

        const token = jwt.sign(user, SECRET, {
            expiresIn: "7d"
        });

        res.json({ user, token });

    } catch {
        res.status(409).json({
            error: "Email already registered"
        });
    }
});

// USER LOGIN
app.post("/api/login", (req, res) => {
    const { email, password } = req.body;

    const user = db.prepare(
        "SELECT * FROM users WHERE email=?"
    ).get((email || "").toLowerCase());

    if (!user || !bcrypt.compareSync(password || "", user.password)) {
        return res.status(401).json({
            error: "Invalid email or password"
        });
    }

    const safeUser = {
        id: user.id,
        name: user.name,
        email: user.email
    };

    const token = jwt.sign(safeUser, SECRET, {
        expiresIn: "7d"
    });

    res.json({
        user: safeUser,
        token
    });
});

// GET LOGGED-IN USER
app.get("/api/me", authenticate, (req, res) => {
    res.json({ user: req.user });
});

// CREATE PROJECT
app.post("/api/projects", authenticate, (req, res) => {
    const { name, description } = req.body;

    if (!name?.trim()) {
        return res.status(400).json({
            error: "Project name required"
        });
    }

    const result = db.prepare(
        "INSERT INTO projects(name,description,owner_id) VALUES(?,?,?)"
    ).run(name, description || "", req.user.id);

    const projectId = Number(result.lastInsertRowid);

    db.prepare(
        "INSERT INTO members(project_id,user_id) VALUES(?,?)"
    ).run(projectId, req.user.id);

    addActivity(projectId, req.user.id, "created the project");

    res.json({
        message: "Project created successfully",
        projectId
    });
});

// GET ALL PROJECTS
app.get("/api/projects", authenticate, (req, res) => {
    const projects = db.prepare(`
        SELECT p.*,
        (SELECT COUNT(*) FROM tasks t
         WHERE t.project_id=p.id) AS task_count,
        (SELECT COUNT(*) FROM tasks t
         WHERE t.project_id=p.id AND t.status='Done') AS done_count
        FROM projects p
        JOIN members m ON p.id=m.project_id
        WHERE m.user_id=?
    `).all(req.user.id);

    res.json({ projects });
});

// ADD TEAM MEMBER
app.post("/api/projects/:id/members", authenticate, (req, res) => {
    const projectId = Number(req.params.id);

    const project = db.prepare(
        "SELECT * FROM projects WHERE id=? AND owner_id=?"
    ).get(projectId, req.user.id);

    if (!project) {
        return res.status(403).json({
            error: "Only the owner can invite members"
        });
    }

    const member = db.prepare(
        "SELECT * FROM users WHERE email=?"
    ).get((req.body.email || "").toLowerCase());

    if (!member) {
        return res.status(404).json({
            error: "User not found"
        });
    }

    db.prepare(
        "INSERT OR IGNORE INTO members(project_id,user_id) VALUES(?,?)"
    ).run(projectId, member.id);

    addActivity(projectId, req.user.id, "added a team member");

    res.json({ message: "Member added successfully" });
});

// GET PROJECT DETAILS
app.get("/api/projects/:id", authenticate, (req, res) => {
    const id = Number(req.params.id);

    if (!isMember(id, req.user.id)) {
        return res.status(403).json({
            error: "Not a project member"
        });
    }

    const project = db.prepare(
        "SELECT * FROM projects WHERE id=?"
    ).get(id);

    const tasks = db.prepare(`
        SELECT t.*, u.name AS assignee_name
        FROM tasks t
        LEFT JOIN users u ON t.assignee_id=u.id
        WHERE t.project_id=?
    `).all(id);

    const members = db.prepare(`
        SELECT u.id,u.name,u.email
        FROM users u
        JOIN members m ON u.id=m.user_id
        WHERE m.project_id=?
    `).all(id);

    const activity = db.prepare(`
        SELECT a.*,u.name
        FROM activity a
        JOIN users u ON a.user_id=u.id
        WHERE a.project_id=?
        ORDER BY a.id DESC LIMIT 12
    `).all(id);

    res.json({ project, tasks, members, activity });
});

// CREATE TASK
app.post("/api/projects/:id/tasks", authenticate, (req, res) => {
    const projectId = Number(req.params.id);

    if (!isMember(projectId, req.user.id)) {
        return res.status(403).json({
            error: "Not a project member"
        });
    }

    const {
        title,
        description,
        priority,
        due_date,
        assignee_id
    } = req.body;

    if (!title?.trim()) {
        return res.status(400).json({
            error: "Task title required"
        });
    }

    if (assignee_id && !isMember(projectId, Number(assignee_id))) {
        return res.status(400).json({
            error: "Assignee must be a project member"
        });
    }

    const result = db.prepare(`
        INSERT INTO tasks
        (project_id,title,description,priority,due_date,assignee_id)
        VALUES(?,?,?,?,?,?)
    `).run(
        projectId,
        title,
        description || "",
        ["Low", "Medium", "High"].includes(priority) ? priority : "Medium",
        due_date || "",
        assignee_id || null
    );

    addActivity(projectId, req.user.id, "created a new task");

    res.json({
        message: "Task created",
        taskId: Number(result.lastInsertRowid)
    });
});

// UPDATE TASK
app.patch("/api/tasks/:id", authenticate, (req, res) => {
    const task = db.prepare(
        "SELECT * FROM tasks WHERE id=?"
    ).get(Number(req.params.id));

    if (!task || !isMember(task.project_id, req.user.id)) {
        return res.status(404).json({
            error: "Task not found"
        });
    }

    const { status, priority, title, due_date } = req.body;

    if (status && !["To do", "In progress", "Done"].includes(status)) {
        return res.status(400).json({ error: "Invalid status" });
    }

    if (priority && !["Low", "Medium", "High"].includes(priority)) {
        return res.status(400).json({ error: "Invalid priority" });
    }

    db.prepare(`
        UPDATE tasks
        SET title=?,status=?,priority=?,due_date=?
        WHERE id=?
    `).run(
        title?.trim() || task.title,
        status || task.status,
        priority || task.priority,
        due_date === undefined ? task.due_date : due_date,
        task.id
    );

    if (status && status !== task.status) {
        addActivity(task.project_id, req.user.id, "updated task status");
    }

    res.json({ message: "Task updated" });
});

// DELETE TASK
app.delete("/api/tasks/:id", authenticate, (req, res) => {
    const task = db.prepare(
        "SELECT * FROM tasks WHERE id=?"
    ).get(Number(req.params.id));

    if (!task || !isMember(task.project_id, req.user.id)) {
        return res.status(404).json({
            error: "Task not found"
        });
    }

    db.prepare(
        "DELETE FROM comments WHERE task_id=?"
    ).run(task.id);

    db.prepare(
        "DELETE FROM tasks WHERE id=?"
    ).run(task.id);

    addActivity(task.project_id, req.user.id, "deleted a task");

    res.json({ message: "Task deleted" });
});

// GET COMMENTS
app.get("/api/tasks/:id/comments", authenticate, (req, res) => {
    const task = db.prepare(
        "SELECT * FROM tasks WHERE id=?"
    ).get(Number(req.params.id));

    if (!task || !isMember(task.project_id, req.user.id)) {
        return res.status(404).json({
            error: "Task not found"
        });
    }

    const comments = db.prepare(`
        SELECT c.*,u.name
        FROM comments c
        JOIN users u ON c.user_id=u.id
        WHERE c.task_id=?
        ORDER BY c.id ASC
    `).all(task.id);

    res.json({ comments });
});

// ADD COMMENT
app.post("/api/tasks/:id/comments", authenticate, (req, res) => {
    const task = db.prepare(
        "SELECT * FROM tasks WHERE id=?"
    ).get(Number(req.params.id));

    const message = (req.body.message || "").trim();

    if (!task || !isMember(task.project_id, req.user.id)) {
        return res.status(404).json({
            error: "Task not found"
        });
    }

    if (!message) {
        return res.status(400).json({
            error: "Comment cannot be empty"
        });
    }

    db.prepare(`
        INSERT INTO comments(task_id,user_id,message)
        VALUES(?,?,?)
    `).run(task.id, req.user.id, message);

    addActivity(task.project_id, req.user.id, "added a comment");

    res.json({ message: "Comment added successfully" });
});

// START SERVER
app.listen(PORT, () => {
    console.log(`ProjectFlow running at http://localhost:${PORT}`);
});