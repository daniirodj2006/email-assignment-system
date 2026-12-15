// ===================================
// TAREAS / CHECKLIST
// - Salen solas de los eventos del calendario tipo Custom Statements,
//   Termination y Out of US List.
// - También se pueden agregar tareas manuales.
// - Cada tarea se puede marcar como completada (se guarda en Firebase).
// ===================================
import { saveFieldToFirebase, loadFieldFromFirebase, listenFieldFromFirebase } from './firebase-config.js';
import { getOccurrencesInRange, onCalendarChange, eventTypes } from './calendario.js';
import { ic, stripEmoji } from './icons.js';

export const TASK_TYPES = ['custom_statement', 'termination', 'out_of_us'];
const EXTRA_TYPE = { key: 'tarea', label: 'Otra tarea', color: '#8A8D88' };

const TEAM = [
    'Mónica Murillo', 'Alejandra Murillo', 'Stephanie Gutierrez',
    'Diana Calderon', 'Daniela Rodriguez', 'Sofia Calderon', 'Alisson Elizondo'
];

let state = {
    manual: [],   // [{ id, title, type, date, persons: [] }]
    done:   {}    // { [taskKey]: { at: ISO } }
};
let loaded = false;
let saving = false;

// ---------- utilidades ----------
const pad = n => String(n).padStart(2, '0');
const toStr = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function todayStr() { return toStr(new Date()); }
function weekRange() {
    const d = new Date();
    const dow = d.getDay();
    const monday = new Date(d); monday.setDate(d.getDate() - (dow === 0 ? 6 : dow - 1));
    const sunday = new Date(monday); sunday.setDate(monday.getDate() + 6);
    return [toStr(monday), toStr(sunday)];
}
const DAY_NAMES = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
function dayLabel(ds) {
    const d = new Date(ds + 'T12:00:00');
    return `${DAY_NAMES[d.getDay()]} ${d.getDate()}`;
}
function typeInfo(key) {
    return eventTypes.find(t => t.key === key) || EXTRA_TYPE;
}
function typeLabel(key) { return stripEmoji(typeInfo(key).label).trim(); }

// Tareas extra que se crean solas a partir de un evento del calendario
// (Custom Statements → además, "Subir custom statements")
const FOLLOW_UPS = {
    custom_statement: [{ suffix: 'subir', label: 'Subir custom statements' }]
};
function firstNames(persons = []) { return persons.map(p => p.split(' ')[0]).join(', '); }
function esc(s = '') {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------- datos ----------
/** Todas las tareas (del calendario + manuales) entre dos fechas */
function collectTasks(start, end) {
    const fromCalendar = getOccurrencesInRange(start, end)
        .filter(ev => TASK_TYPES.includes(ev.type))
        .flatMap(ev => {
            const base = {
                key:     `evt:${ev.id}:${ev._dateKey}`,
                date:    ev._dateKey,
                type:    ev.type,
                title:   ev.note || '',
                persons: ev.persons || [],
                source:  'calendar'
            };
            const extras = (FOLLOW_UPS[ev.type] || []).map(f => ({
                ...base,
                key:   `${base.key}:${f.suffix}`,   // se marca aparte de la tarea principal
                label: f.label
            }));
            return [base, ...extras];
        });
    const manual = state.manual
        .filter(t => t.date >= start && t.date <= end)
        .flatMap(t => {
            const base = { key: `man:${t.id}`, date: t.date, type: t.type, title: t.title || '', persons: t.persons || [], source: 'manual', id: t.id };
            const extras = (FOLLOW_UPS[t.type] || []).map(f => ({ ...base, key: `${base.key}:${f.suffix}`, label: f.label }));
            return [base, ...extras];
        });

    return [...fromCalendar, ...manual].sort((a, b) =>
        a.date.localeCompare(b.date) || TASK_TYPES.indexOf(a.type) - TASK_TYPES.indexOf(b.type));
}
const isDone = key => !!state.done[key];

function save() {
    saving = true;
    saveFieldToFirebase('tasks', { manual: state.manual, done: state.done });
    setTimeout(() => { saving = false; }, 400);
}

function toggleDone(key) {
    if (state.done[key]) delete state.done[key];
    else state.done[key] = { at: new Date().toISOString() };
    save();
    renderAll();
}

// ---------- render ----------
let range = 'today';   // 'today' | 'week'

const AVATAR_COLORS = ['#4C7D7A', '#85458A', '#1C5687', '#AF6D04', '#D6457F', '#3FA7D6', '#64748B'];

/** Separa cada tarea en una por persona (cada quien marca la suya) */
function expandPerPerson(tasks) {
    const out = [];
    tasks.forEach(t => {
        const people = t.persons.length ? t.persons : [''];
        people.forEach(person => out.push({ ...t, person, key: person ? `${t.key}:${person}` : t.key }));
    });
    return out;
}

function taskItemHTML(t) {
    const info = typeInfo(t.type);
    const done = isDone(t.key);
    return `
        <li class="task-item ${done ? 'is-done' : ''}" style="--task-color:${info.color}">
            <label class="task-check">
                <input type="checkbox" data-task="${esc(t.key)}" ${done ? 'checked' : ''} aria-label="Marcar ${esc(t.label || typeLabel(t.type))}">
                <span class="task-box">${ic('check')}</span>
            </label>
            <div class="task-body">
                <span class="task-type">${esc(t.label || typeLabel(t.type))}</span>
                ${t.title ? `<span class="task-title">${esc(t.title)}</span>` : ''}
                <span class="task-meta">
                    ${range === 'week' ? `<span>${dayLabel(t.date)}</span>` : ''}
                    ${t.source === 'calendar' ? `<span>${ic('calendar')} Calendario</span>` : ''}
                    ${done ? `<span class="task-done-tag">Task completed</span>` : ''}
                </span>
            </div>
            ${t.source === 'manual'
                ? `<button class="task-del" title="Eliminar tarea" data-del="${esc(t.id)}">${ic('trash')}</button>`
                : ''}
        </li>`;
}

function bindList(root) {
    root.querySelectorAll('input[data-task]').forEach(chk =>
        chk.addEventListener('change', () => toggleDone(chk.dataset.task)));
    root.querySelectorAll('[data-del]').forEach(btn =>
        btn.addEventListener('click', () => {
            if (!confirm('¿Eliminar esta tarea?')) return;
            const id = btn.dataset.del;
            state.manual = state.manual.filter(t => t.id !== id);
            Object.keys(state.done).forEach(k => { if (k.startsWith(`man:${id}`)) delete state.done[k]; });
            save();
            renderAll();
        }));
    root.querySelectorAll('[data-add-for]').forEach(btn =>
        btn.addEventListener('click', () => openNewTaskModal(btn.dataset.addFor)));
}

/** Tablero: una tarjeta por persona con sus tareas */
function renderBoard() {
    const board = document.getElementById('tasksBoard');
    if (!board) return;
    const today = todayStr();
    const [start, end] = range === 'today' ? [today, today] : weekRange();
    const items = expandPerPerson(collectTasks(start, end));

    // Progreso general
    const prog = document.getElementById('tasksProgress');
    const done = items.filter(t => isDone(t.key)).length;
    if (prog) {
        prog.innerHTML = items.length
            ? `<div class="tasks-bar"><span style="width:${Math.round(done / items.length * 100)}%"></span></div>
               <span>${done} de ${items.length} completadas ${range === 'today' ? 'hoy' : 'esta semana'}</span>`
            : `<span>No hay tareas ${range === 'today' ? 'para hoy' : 'esta semana'}.</span>`;
    }

    const columns = [...TEAM, ''];   // '' = sin asignar
    board.innerHTML = columns.map((person, i) => {
        const mine = items.filter(t => t.person === person);
        if (person === '' && !mine.length) return '';
        const pending = mine.filter(t => !isDone(t.key)).length;
        const name = person ? person.split(' ')[0] : 'Sin asignar';
        const initials = person ? person.split(' ').map(w => w[0]).slice(0, 2).join('') : '?';
        const color = person ? AVATAR_COLORS[i % AVATAR_COLORS.length] : '#8A8D88';
        return `
            <article class="person-tasks ${mine.length && !pending ? 'all-done' : ''}">
                <div class="person-tasks-head">
                    <span class="avatar" style="--av:${color}">${initials}</span>
                    <div class="person-tasks-name">
                        <strong>${name}</strong>
                        <span>${mine.length ? (pending ? `${pending} pendiente${pending > 1 ? 's' : ''}` : 'Todo listo') : 'Sin tareas'}</span>
                    </div>
                    ${person ? `<button class="btn-icon" title="Agregar tarea a ${name}" data-add-for="${esc(person)}">${ic('plus')}</button>` : ''}
                </div>
                ${mine.length
                    ? `<ul class="task-list">${mine.map(taskItemHTML).join('')}</ul>`
                    : `<p class="tasks-empty">—</p>`}
            </article>`;
    }).join('');
    bindList(board);
}

function renderAll() { renderBoard(); }

// ---------- nueva tarea ----------
function openNewTaskModal(preselect = '') {
    let modal = document.getElementById('taskModal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'taskModal';
        modal.className = 'modal-overlay';
        document.body.appendChild(modal);
    }
    const typeOptions = [...TASK_TYPES.map(k => ({ key: k, label: typeLabel(k) })), { key: 'tarea', label: 'Otra tarea' }]
        .map(t => `<option value="${t.key}">${t.label}</option>`).join('');
    const people = TEAM.map(p => `
        <label class="person-checkbox-label">
            <input type="checkbox" name="taskPerson" value="${p}" ${p === preselect ? 'checked' : ''}><span>${p.split(' ')[0]}</span>
        </label>`).join('');

    modal.innerHTML = `
        <div class="modal-content note-modal-content">
            <div class="note-modal-header">
                <h3>${ic('plus')} Nueva tarea</h3>
                <button class="modal-close-btn" id="closeTaskModal">${ic('x')}</button>
            </div>
            <div class="note-modal-body">
                <div class="form-group">
                    <label class="form-label">${ic('tag')} Tipo</label>
                    <select id="taskType" class="modal-select">${typeOptions}</select>
                </div>
                <div class="form-group">
                    <label class="form-label">${ic('note')} Detalle (opcional)</label>
                    <input type="text" id="taskTitle" class="modal-input" placeholder="Ej: Cliente ABC, revisar lista">
                </div>
                <div class="form-group">
                    <label class="form-label">${ic('calendar')} Fecha</label>
                    <input type="date" id="taskDate" class="modal-input" value="${todayStr()}">
                </div>
                <div class="form-group">
                    <label class="form-label">${ic('users')} ¿A quién le toca? (opcional)</label>
                    <div class="persons-checkbox-grid">${people}</div>
                </div>
                <button id="saveTaskBtn" class="btn-confirm" style="width:100%">Guardar tarea</button>
            </div>
        </div>`;
    modal.classList.add('active');

    const close = () => modal.classList.remove('active');
    document.getElementById('closeTaskModal').onclick = close;
    modal.onclick = e => { if (e.target === modal) close(); };
    document.getElementById('saveTaskBtn').onclick = () => {
        const date = document.getElementById('taskDate').value;
        if (!date) { alert('Elige la fecha de la tarea.'); return; }
        state.manual.push({
            id:      `task_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            type:    document.getElementById('taskType').value,
            title:   document.getElementById('taskTitle').value.trim(),
            date,
            persons: [...modal.querySelectorAll('input[name="taskPerson"]:checked')].map(c => c.value)
        });
        save();
        renderAll();
        close();
    };
}

// ---------- inicio ----------
export function initTasks() {
    if (loaded) { renderAll(); return; }
    loaded = true;

    document.getElementById('addTaskBtn')?.addEventListener('click', () => openNewTaskModal());
    document.querySelectorAll('.seg-btn[data-range]').forEach(btn => btn.addEventListener('click', () => {
        range = btn.dataset.range;
        document.querySelectorAll('.seg-btn[data-range]').forEach(b => b.classList.toggle('active', b === btn));
        renderAll();
    }));
    onCalendarChange(renderAll);

    const apply = data => {
        state.manual = Array.isArray(data?.manual) ? data.manual : [];
        state.done   = (data && typeof data.done === 'object' && data.done) ? data.done : {};
        renderAll();
    };
    loadFieldFromFirebase('tasks', apply);
    listenFieldFromFirebase('tasks', data => { if (!saving) apply(data); });
}