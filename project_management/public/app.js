const $ = id => document.getElementById(id);

let token = localStorage.getItem("token") || "";
let user = JSON.parse(localStorage.getItem("user") || "null");
let mode = "login";
let currentProject = null;
let tasks = [];
let members = [];
let commentTaskId = null;

// API CONNECTION
async function api(url, options = {}) {
    const response = await fetch("/api" + url, {
        ...options,
        headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: "Bearer " + token } : {})
        }
    });

    const data = await response.json();

    if (!response.ok) {
        throw new Error(data.error || "Something went wrong");
    }

    return data;
}

// SAFE HTML DISPLAY
function escapeHTML(value = "") {
    return String(value).replace(/[&<>"']/g, c => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    }[c]));
}

// NOTIFICATION
function notify(message) {
    const box = $("notification");
    box.textContent = message;
    box.style.display = "block";

    setTimeout(() => {
        box.style.display = "none";
    }, 2500);
}

// AUTHENTICATION MODE
function setMode(newMode) {
    mode = newMode;

    $("name").hidden = mode !== "register";

    $("loginTab").classList.toggle(
        "active", mode === "login"
    );

    $("registerTab").classList.toggle(
        "active", mode === "register"
    );

    $("authButton").textContent =
        mode === "login" ? "Login" : "Create Account";
}

$("loginTab").onclick = () => setMode("login");
$("registerTab").onclick = () => setMode("register");

// REGISTER AND LOGIN
$("authForm").onsubmit = async event => {
    event.preventDefault();

    try {
        const endpoint =
            mode === "login" ? "/login" : "/register";

        const data = await api(endpoint, {
            method: "POST",
            body: JSON.stringify({
                name: $("name").value,
                email: $("email").value,
                password: $("password").value
            })
        });

        token = data.token;
        user = data.user;

        localStorage.setItem("token", token);
        localStorage.setItem("user", JSON.stringify(user));

        showDashboard();

    } catch (error) {
        $("authMessage").textContent = error.message;
    }
};

// SHOW DASHBOARD
function showDashboard() {
    $("authSection").hidden = true;
    $("dashboard").hidden = false;

    $("welcomeUser").textContent =
        "Hello, " + user.name;

    loadProjects();
}

// LOGOUT
$("logoutButton").onclick = () => {
    localStorage.removeItem("token");
    localStorage.removeItem("user");

    token = "";
    user = null;

    currentProject = null;

    $("dashboard").hidden = true;
    $("authSection").hidden = false;

    setMode("login");
};

// LOAD PROJECTS
async function loadProjects() {
    try {
        const data = await api("/projects");

        const container = $("projectsList");

        if (!data.projects.length) {
            container.innerHTML =
                "<p>No projects yet. Create your first project!</p>";
            return;
        }

        container.innerHTML = data.projects.map(project => {
            const percentage = project.task_count
                ? Math.round(
                    project.done_count /
                    project.task_count * 100
                )
                : 0;

            return `
                <div class="project-card"
                     data-project="${project.id}">

                    <h3>✦ ${escapeHTML(project.name)}</h3>

                    <p>
                        ${escapeHTML(
                            project.description || "Team project"
                        )}
                    </p>

                    <div class="progress-track">
                        <div class="progress-fill"
                             style="width:${percentage}%">
                        </div>
                    </div>

                    <div class="project-meta">
                        <span>
                            ${project.done_count}/${project.task_count}
                            completed
                        </span>
                        <strong>${percentage}%</strong>
                    </div>

                </div>
            `;
        }).join("");

        document.querySelectorAll("[data-project]")
            .forEach(card => {
                card.onclick = () =>
                    openProject(Number(card.dataset.project));
            });

    } catch (error) {
        notify(error.message);
    }
}

// CREATE PROJECT FORM
$("createProjectButton").onclick = () => {
    $("projectForm").hidden =
        !$("projectForm").hidden;
};

$("projectForm").onsubmit = async event => {
    event.preventDefault();

    try {
        await api("/projects", {
            method: "POST",
            body: JSON.stringify({
                name: $("projectName").value,
                description: $("projectDescription").value
            })
        });

        $("projectForm").reset();
        $("projectForm").hidden = true;

        notify("Project created successfully!");

        loadProjects();

    } catch (error) {
        notify(error.message);
    }
};

// OPEN PROJECT
async function openProject(id) {
    try {
        currentProject = id;

        const data = await api("/projects/" + id);

        $("projectsList").hidden = true;
        $("workspace").hidden = false;

        $("currentProjectName").textContent =
            data.project.name;

        $("currentProjectDescription").textContent =
            data.project.description || "Team workspace";

        tasks = data.tasks;
        members = data.members;

        loadMembers();
        renderTasks();
        loadActivity(data.activity);

    } catch (error) {
        notify(error.message);
    }
}

// BACK TO PROJECTS
$("backButton").onclick = () => {
    currentProject = null;

    $("workspace").hidden = true;
    $("projectsList").hidden = false;

    loadProjects();
};

// CREATE TASK
$("addTaskButton").onclick = () => {
    $("taskForm").hidden = !$("taskForm").hidden;

    $("taskAssignee").innerHTML =
        '<option value="">Unassigned</option>' +
        members.map(member => `
            <option value="${member.id}">
                ${escapeHTML(member.name)}
            </option>
        `).join("");
};

$("taskForm").onsubmit = async event => {
    event.preventDefault();

    try {
        await api(`/projects/${currentProject}/tasks`, {
            method: "POST",
            body: JSON.stringify({
                title: $("taskTitle").value,
                description: $("taskDescription").value,
                priority: $("taskPriority").value,
                due_date: $("taskDueDate").value,
                assignee_id: $("taskAssignee").value || null
            })
        });

        $("taskForm").reset();
        $("taskForm").hidden = true;

        notify("Task added successfully!");

        refreshProject();

    } catch (error) {
        notify(error.message);
    }
};

// REFRESH PROJECT DATA
async function refreshProject() {
    if (!currentProject) return;

    const data = await api(
        "/projects/" + currentProject
    );

    tasks = data.tasks;
    members = data.members;

    renderTasks();
    loadMembers();
    loadActivity(data.activity);
}

// DISPLAY TASKS
function renderTasks() {
    const todo = $("todoTasks");
    const progress = $("progressTasks");
    const done = $("doneTasks");

    todo.innerHTML = "";
    progress.innerHTML = "";
    done.innerHTML = "";

    const search = $("searchTasks").value.toLowerCase();
    const priority = $("filterPriority").value;

    let total = 0;
    let active = 0;
    let completed = 0;

    tasks.forEach(task => {
        if (task.status === "Done") completed++;
        if (task.status === "In progress") active++;

        const matchesSearch =
            task.title.toLowerCase().includes(search) ||
            (task.description || "").toLowerCase().includes(search);

        const matchesPriority =
            priority === "All" || task.priority === priority;

        if (!matchesSearch || !matchesPriority) return;

        total++;

        const card = document.createElement("div");
        card.className = "task-card";

        const overdue = task.due_date &&
            task.due_date < new Date().toISOString().slice(0, 10) &&
            task.status !== "Done";

        card.innerHTML = `
            <h4>${escapeHTML(task.title)}</h4>

            <p>${escapeHTML(task.description || "")}</p>

            <div class="task-info">
                <span class="priority ${task.priority}">
                    ${task.priority}
                </span>

                <span>
                    ${task.due_date
                        ? (overdue ? "⚠ Overdue: " : "Due: ") +
                          escapeHTML(task.due_date)
                        : "No due date"}
                </span>
            </div>

            <div class="task-info">
                <span>
                    ${escapeHTML(task.assignee_name || "Unassigned")}
                </span>
            </div>

            <select class="status-select"
                    aria-label="Change task status">
                <option ${task.status === "To do" ? "selected" : ""}>
                    To do
                </option>

                <option ${task.status === "In progress" ? "selected" : ""}>
                    In progress
                </option>

                <option ${task.status === "Done" ? "selected" : ""}>
                    Done
                </option>
            </select>

            <div class="task-actions">
                <button class="comment-button">
                    Comments
                </button>

                <button class="delete-button">
                    Delete
                </button>
            </div>
        `;

        card.querySelector(".status-select").onchange =
            event => updateTask(task.id, {
                status: event.target.value
            });

        card.querySelector(".comment-button").onclick =
            () => openComments(task.id);

        card.querySelector(".delete-button").onclick =
            () => deleteTask(task.id);

        if (task.status === "To do") {
            todo.appendChild(card);
        } else if (task.status === "In progress") {
            progress.appendChild(card);
        } else {
            done.appendChild(card);
        }
    });

    $("totalTasks").textContent = tasks.length;
    $("activeTasks").textContent = active;
    $("completedTasks").textContent = completed;

    if (!total) {
        const message = document.createElement("p");
        message.textContent = "No matching tasks found.";
        message.style.color = "#888";

        todo.appendChild(message);
    }
}

// UPDATE TASK STATUS
async function updateTask(id, changes) {
    try {
        await api("/tasks/" + id, {
            method: "PATCH",
            body: JSON.stringify(changes)
        });

        notify("Task updated!");
        await refreshProject();

    } catch (error) {
        notify(error.message);
    }
}

// DELETE TASK
async function deleteTask(id) {
    if (!confirm("Are you sure you want to delete this task?")) {
        return;
    }

    try {
        await api("/tasks/" + id, {
            method: "DELETE"
        });

        notify("Task deleted!");
        await refreshProject();

    } catch (error) {
        notify(error.message);
    }
}

// SEARCH AND FILTER
$("searchTasks").oninput = renderTasks;
$("filterPriority").onchange = renderTasks;

// TEAM MEMBERS
function loadMembers() {
    $("membersList").innerHTML = members.map(member => `
        <div class="member-item">
            <strong>${escapeHTML(member.name)}</strong>
            <small>${escapeHTML(member.email)}</small>
        </div>
    `).join("");
}

// INVITE MEMBER
$("inviteForm").onsubmit = async event => {
    event.preventDefault();

    try {
        const data = await api(
            `/projects/${currentProject}/members`,
            {
                method: "POST",
                body: JSON.stringify({
                    email: $("memberEmail").value
                })
            }
        );

        $("memberEmail").value = "";

        notify(data.message);

        await refreshProject();

    } catch (error) {
        notify(error.message);
    }
};

// RECENT ACTIVITY
function loadActivity(activity) {
    $("activityList").innerHTML = activity.length
        ? activity.map(item => `
            <div class="activity-item">
                <strong>${escapeHTML(item.name)}</strong>
                ${escapeHTML(item.message)}
                <small>${escapeHTML(item.created_at)}</small>
            </div>
        `).join("")
        : "<p>No activity yet.</p>";
}

// OPEN COMMENTS
async function openComments(taskId) {
    commentTaskId = taskId;

    try {
        const data = await api(
            `/tasks/${taskId}/comments`
        );

        $("commentsList").innerHTML =
            data.comments.length
                ? data.comments.map(comment => `
                    <div class="comment-item">
                        <strong>${escapeHTML(comment.name)}</strong>
                        <p>${escapeHTML(comment.message)}</p>
                        <small>${escapeHTML(comment.created_at)}</small>
                    </div>
                `).join("")
                : "<p>No comments yet.</p>";

        $("commentDialog").showModal();

    } catch (error) {
        notify(error.message);
    }
}

// POST COMMENT
$("commentForm").onsubmit = async event => {
    event.preventDefault();

    try {
        await api(
            `/tasks/${commentTaskId}/comments`,
            {
                method: "POST",
                body: JSON.stringify({
                    message: $("commentMessage").value
                })
            }
        );

        $("commentMessage").value = "";

        $("commentDialog").close();

        notify("Comment added!");

        refreshProject();

    } catch (error) {
        notify(error.message);
    }
};

// CLOSE COMMENTS
$("closeComments").onclick = () => {
    $("commentDialog").close();
};

// AUTO LOGIN
if (token && user) {
    api("/me")
        .then(showDashboard)
        .catch(() => {
            localStorage.removeItem("token");
            localStorage.removeItem("user");

            token = "";
            user = null;

            $("authSection").hidden = false;
            $("dashboard").hidden = true;
        });
} else {
    setMode("login");
}