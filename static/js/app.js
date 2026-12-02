(function () {
  "use strict";

  var STORAGE_KEY = "rrhh-asistencia-planillas-v4";
  var state = {
    mode: "demo",
    db: null,
    auth: null,
    currentUser: null,
    employees: [],
    balances: {},
    movements: [],
    attendance: [],
    filteredEmployeeId: null
  };

  function buildRealSeed() {
    var empleados = window.EMPLEADOS_LOCAL || [];
    var balances = {};
    empleados.forEach(function (e) { balances["emp-" + e.legajo] = 0; });
    return {
      employees: empleados.map(function (e) {
        return { id: "emp-" + e.legajo, legajo: e.legajo, nombre: e.nombre, jornada: e.jornada };
      }),
      balances: balances,
      movements: [],
      attendance: [],
      appliedSheets: []
    };
  }
  var demoSeed = buildRealSeed();

  function byId(id) {
    return document.getElementById(id);
  }

  function showMessage(element, message, isError) {
    element.textContent = message || "";
    element.classList.toggle("error", Boolean(isError));
    element.classList.toggle("success", Boolean(message) && !isError);
  }

  function setScreen(showApp) {
    byId("access-screen").classList.toggle("hidden", showApp);
    byId("app-screen").classList.toggle("hidden", !showApp);
  }

  function showApplication(userLabel) {
    setScreen(true);
    byId("user-display").textContent = userLabel || "";
    byId("mode-badge").textContent = state.mode === "demo" ? "DEMO LOCAL" : ((state.currentUser && state.currentUser.rol) || "FIRESTORE API");
    byId("mode-badge").classList.toggle("demo-badge", state.mode === "demo");
    var canManage = state.mode === "demo" || (state.currentUser && state.currentUser.rol === "SUPERADMIN");
    state.canManage = Boolean(canManage);
    ["attendance-form", "employee-form", "movement-form"].forEach(function (formId) {
      byId(formId).classList.toggle("hidden", !canManage);
    });
    document.querySelectorAll(".readonly-note").forEach(function (note) {
      note.classList.toggle("hidden", Boolean(canManage));
    });
    setBusy(byId("login-submit"), false);
    showMessage(byId("login-status"), "");
    render();
  }

  // Estado de carga en botones: deshabilita, anuncia y muestra spinner (CSS).
  function setBusy(button, busy, busyLabel) {
    if (!button) return;
    if (busy) {
      if (!button.dataset.label) button.dataset.label = button.textContent;
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
      if (busyLabel) button.textContent = busyLabel;
    } else {
      button.disabled = false;
      button.removeAttribute("aria-busy");
      if (button.dataset.label) {
        button.textContent = button.dataset.label;
        delete button.dataset.label;
      }
    }
  }

  function activatePanel(targetId) {
    document.querySelectorAll(".nav-button").forEach(function (item) {
      var isActive = item.dataset.target === targetId;
      item.classList.toggle("active", isActive);
      if (isActive) {
        item.setAttribute("aria-current", "page");
      } else {
        item.removeAttribute("aria-current");
      }
    });
    document.querySelectorAll(".panel").forEach(function (panel) {
      panel.classList.toggle("hidden", panel.id !== targetId);
    });
  }

  function deepCopy(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function loadDemoState() {
    try {
      var saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved) {
        var parsed = JSON.parse(saved);
        if (parsed && Array.isArray(parsed.employees) && parsed.balances && Array.isArray(parsed.movements)) {
          return parsed;
        }
      }
    } catch (error) {
      console.warn("No se pudo leer el estado local de la demo.", error);
    }
    return deepCopy(demoSeed);
  }

  function saveDemoState() {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
      employees: state.employees,
      balances: state.balances,
      movements: state.movements,
      attendance: state.attendance,
      appliedSheets: state.appliedSheets || []
    }));
  }

  function initialize() {
    byId("attendance-date").value = new Date().toISOString().slice(0, 10);
    bindEvents();

    if (window.firebase && window.firebase.apps && window.firebase.apps.length > 0) {
      initializeBackendMode();
    } else {
      byId("login-form").classList.add("hidden");
      byId("login-error").textContent = "Firebase no está configurado. Podés entrar a la demo sin datos reales.";
    }
  }

  function bindEvents() {
    byId("demo-button").addEventListener("click", enterDemo);
    byId("login-form").addEventListener("submit", signIn);
    byId("logout-button").addEventListener("click", signOut);
    byId("employee-form").addEventListener("submit", createEmployee);
    byId("movement-form").addEventListener("submit", registerMovement);
    byId("attendance-form").addEventListener("submit", registerAttendance);
    byId("show-all-movements").addEventListener("click", function () {
      state.filteredEmployeeId = null;
      renderMovements();
    });

    if (byId("sheet-select")) {
      fillSheetSelect();
      byId("sheet-select").addEventListener("change", loadRealSheet);
    }
    if (byId("apply-all-btn")) {
      byId("apply-all-btn").addEventListener("click", applyAllSheets);
    }
    if (byId("upload-sheet-input")) {
      byId("upload-sheet-input").addEventListener("change", handleCustomSheetUpload);
    }
    if (byId("process-vision-btn")) {
      byId("process-vision-btn").addEventListener("click", processVisionSheet);
    }
    if (byId("apply-to-bank-btn")) {
      byId("apply-to-bank-btn").addEventListener("click", applyVisionResultsToBank);
    }

    document.querySelectorAll(".nav-button").forEach(function (button) {
      button.addEventListener("click", function () {
        activatePanel(button.dataset.target);
      });
    });
    document.querySelectorAll("[data-goto]").forEach(function (link) {
      link.addEventListener("click", function () {
        activatePanel(link.dataset.goto);
      });
    });
  }

  function initializeBackendMode() {
    state.mode = "flask";
    try {
      state.auth = window.firebase.auth();
      state.db = null;
      byId("login-form").classList.remove("hidden");
      byId("login-error").textContent = "";
      state.auth.onAuthStateChanged(function (user) {
        if (!user) {
          state.currentUser = null;
          setBusy(byId("login-submit"), false);
          showMessage(byId("login-status"), "");
          setScreen(false);
          return;
        }
        setBusy(byId("login-submit"), true, "Cargando datos…");
        byId("login-status").textContent = "Validando acceso y cargando empleados…";
        loadBackendUser().then(function () {
          return loadBackendState();
        }).then(function () {
          showApplication((state.currentUser && state.currentUser.nombre) || user.email || "Usuario autenticado");
        }).catch(function (error) {
          setScreen(false);
          setBusy(byId("login-submit"), false);
          showMessage(byId("login-status"), "");
          showMessage(byId("login-error"), "No se pudo validar el acceso al backend: " + error.message, true);
          state.auth.signOut();
        });
      });
      fetchJson("/api/health").catch(function () {
        showMessage(byId("login-error"), "El backend Flask no está disponible. Podés usar la demo sin datos reales.", true);
      });
    } catch (error) {
      state.mode = "demo";
      byId("login-form").classList.add("hidden");
      byId("login-error").textContent = "Firebase no está configurado. Podés entrar a la demo sin datos reales.";
    }
  }

  function buildApiHeaders(extraHeaders) {
    var headers = Object.assign({}, extraHeaders || {});
    var user = state.auth && state.auth.currentUser;
    if (!user) {
      return Promise.resolve(headers);
    }
    return user.getIdToken().then(function (token) {
      headers.Authorization = "Bearer " + token;
      return headers;
    });
  }

  function fetchJson(path, options) {
    var requestOptions = Object.assign({}, options || {});
    return buildApiHeaders(requestOptions.headers).then(function (headers) {
      requestOptions.headers = headers;
      return fetch(path, requestOptions);
    }).then(function (response) {
      var contentType = response.headers.get("content-type") || "";
      var payloadPromise = contentType.indexOf("application/json") !== -1 ? response.json() : response.text();
      return payloadPromise.then(function (payload) {
        if (!response.ok) {
          var message = payload && typeof payload === "object" ? (payload.error || payload.message) : payload;
          throw new Error(message || "Error del backend (" + response.status + ").");
        }
        return payload;
      });
    });
  }

  function loadBackendUser() {
    return fetchJson("/api/auth/me").then(function (user) {
      state.currentUser = user;
    });
  }

  function signIn(event) {
    event.preventDefault();
    if (!state.auth) {
      showMessage(byId("login-error"), "Firebase no está configurado; usá la demo pública.", true);
      return;
    }
    showMessage(byId("login-error"), "");
    setBusy(byId("login-submit"), true, "Ingresando…");
    state.auth.signInWithEmailAndPassword(byId("email").value.trim(), byId("password").value)
      .catch(function (error) {
        setBusy(byId("login-submit"), false);
        showMessage(byId("login-error"), "No se pudo iniciar sesión: " + error.message, true);
      });
  }

  function signOut() {
    if (state.auth && state.auth.currentUser) {
      state.auth.signOut();
    } else {
      state.currentUser = null;
      setScreen(false);
    }
  }

  function enterDemo() {
    state.mode = "demo";
    state.db = null;
    state.auth = null;
    state.currentUser = null;
    var data = loadDemoState();
    state.employees = data.employees;
    state.balances = data.balances;
    state.movements = data.movements;
    state.attendance = data.attendance || [];
    state.appliedSheets = data.appliedSheets || [];
    // El banco se calcula automáticamente con todas las planillas cargadas.
    getSheets().forEach(applySheet);
    saveDemoState();
    state.filteredEmployeeId = null;
    showApplication("Demo pública");
  }

  function loadBackendState() {
    return Promise.all([
      fetchJson("/api/employees"),
      fetchJson("/api/movements"),
      fetchJson("/api/attendance")
    ]).then(function (results) {
      var employees = Array.isArray(results[0]) ? results[0] : [];
      var movements = Array.isArray(results[1]) ? results[1] : [];
      var attendance = Array.isArray(results[2]) ? results[2] : [];
      state.employees = employees.map(function (employee) {
        return { id: employee.id, nombre: employee.nombre };
      });
      state.balances = {};
      employees.forEach(function (employee) {
        state.balances[employee.id] = Number(employee.saldo_horas || 0);
      });
      state.movements = movements.map(function (movement) {
        return {
          id: movement.id,
          empleadoId: movement.empleado_id,
          empleadoNombre: movement.empleado_nombre,
          tipo: movement.tipo,
          horas: Number(movement.horas || 0),
          saldoResultante: Number(movement.saldo_resultante || 0),
          detalle: movement.detalle || "",
          fecha: movement.fecha || ""
        };
      });
      state.attendance = attendance.map(function (entry) {
        return {
          id: entry.id,
          empleadoId: entry.empleado_id,
          empleadoNombre: entry.empleado_nombre,
          estado: entry.estado,
          fecha: entry.fecha || ""
        };
      });
      state.filteredEmployeeId = null;
    });
  }

  function render() {
    // Estado vacío de Asistencia: sin empleados no hay a quién registrar.
    var hasEmployees = state.employees.length > 0;
    byId("empty-attendance").classList.toggle("hidden", hasEmployees || !state.canManage);
    byId("attendance-form").classList.toggle("hidden", !hasEmployees || !state.canManage);
    renderEmployeeSelectors();
    renderSummary();
    renderBalances();
    renderMovements();
  }

  function renderEmployeeSelectors() {
    ["attendance-employee", "movement-employee"].forEach(function (selectId) {
      var select = byId(selectId);
      var previous = select.value;
      select.replaceChildren();
      var placeholder = document.createElement("option");
      placeholder.value = "";
      placeholder.textContent = state.employees.length ? "Seleccioná un empleado" : "Primero agregá un empleado";
      select.appendChild(placeholder);
      state.employees.forEach(function (employee) {
        var option = document.createElement("option");
        option.value = employee.id;
        option.textContent = employee.nombre;
        select.appendChild(option);
      });
      if (state.employees.some(function (employee) { return employee.id === previous; })) {
        select.value = previous;
      }
    });
  }

  function renderSummary() {
    var total = state.employees.reduce(function (sum, employee) {
      return sum + Number(state.balances[employee.id] || 0);
    }, 0);
    byId("employee-count").textContent = String(state.employees.length);
    byId("total-hours").textContent = formatHours(total);
  }

  function renderBalances() {
    var body = byId("balances-body");
    body.replaceChildren();
    byId("empty-employees").classList.toggle("hidden", state.employees.length > 0);

    state.employees.forEach(function (employee) {
      var row = document.createElement("tr");
      var name = document.createElement("td");
      name.textContent = employee.nombre;
      var balance = document.createElement("td");
      balance.className = "balance-cell num";
      balance.textContent = formatHours(state.balances[employee.id] || 0);
      var action = document.createElement("td");
      var button = document.createElement("button");
      button.type = "button";
      button.className = "text-button";
      button.textContent = "Ver movimientos";
      button.setAttribute("aria-label", "Ver movimientos de " + employee.nombre);
      button.addEventListener("click", function () {
        state.filteredEmployeeId = employee.id;
        byId("movement-heading").textContent = "Movimientos de " + employee.nombre;
        renderMovements();
      });
      action.appendChild(button);
      row.append(name, balance, action);
      body.appendChild(row);
    });
  }

  function renderMovements() {
    var body = byId("movements-body");
    body.replaceChildren();
    var employeeById = {};
    state.employees.forEach(function (employee) { employeeById[employee.id] = employee; });
    var items = state.movements.filter(function (movement) {
      return !state.filteredEmployeeId || movement.empleadoId === state.filteredEmployeeId;
    });
    items.sort(function (left, right) {
      return new Date(right.fecha).getTime() - new Date(left.fecha).getTime();
    });
    byId("empty-movements").classList.toggle("hidden", items.length > 0);
    byId("show-all-movements").classList.toggle("hidden", !state.filteredEmployeeId);
    if (!state.filteredEmployeeId) {
      byId("movement-heading").textContent = "Movimientos recientes";
    }

    items.forEach(function (movement) {
      var row = document.createElement("tr");
      var date = document.createElement("td");
      date.textContent = formatDate(movement.fecha);
      var name = document.createElement("td");
      name.textContent = movement.empleadoNombre || (employeeById[movement.empleadoId] || {}).nombre || "Empleado";
      var isReturn = movement.tipo === "DEVOLUCION";
      var isPaid = movement.tipo === "EXTRA_PAGADA";
      var type = document.createElement("td");
      type.appendChild(createBadge(isPaid ? "Extra pagada" : isReturn ? "Devolución" : "Acumulación", isPaid ? "neutral" : isReturn ? "warning" : "success"));
      var hours = document.createElement("td");
      hours.className = "num";
      hours.textContent = (isReturn ? "−" : "+") + formatHours(movement.horas);
      var balance = document.createElement("td");
      balance.className = "num balance-cell";
      balance.textContent = formatHours(movement.saldoResultante);
      var note = document.createElement("td");
      note.className = "wrap";
      note.textContent = movement.detalle || "—";
      row.append(date, name, type, hours, balance, note);
      body.appendChild(row);
    });
  }

  function createEmployee(event) {
    event.preventDefault();
    var nameInput = byId("employee-name");
    var name = nameInput.value.trim();
    if (!name) {
      showMessage(byId("hours-message"), "Escribí el nombre del empleado.", true);
      return;
    }

    if (state.mode === "demo") {
      var demoEmployee = { id: "demo-" + Date.now(), nombre: name };
      state.employees.push(demoEmployee);
      state.balances[demoEmployee.id] = 0;
      saveDemoState();
      nameInput.value = "";
      render();
      showMessage(byId("hours-message"), "Empleado agregado con saldo inicial de 0,00 horas.");
      return;
    }

    var submitButton = event.submitter || byId("employee-form").querySelector("[type=submit]");
    setBusy(submitButton, true, "Agregando…");
    fetchJson("/api/employees", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nombre: name })
    }).then(function () {
      nameInput.value = "";
      return loadBackendState();
    }).then(render).then(function () {
      showMessage(byId("hours-message"), "Empleado agregado con saldo inicial de 0,00 horas.");
    }).catch(function (error) {
      showMessage(byId("hours-message"), "No se pudo agregar el empleado: " + error.message, true);
    }).then(function () {
      setBusy(submitButton, false);
    });
  }

  function registerMovement(event) {
    event.preventDefault();
    var kind = event.submitter ? event.submitter.dataset.kind : "ACUMULACION";
    var employeeId = byId("movement-employee").value;
    var hours = Number(byId("movement-hours").value);
    var detail = byId("movement-note").value.trim();
    var employee = state.employees.find(function (item) { return item.id === employeeId; });

    if (!employee) {
      showMessage(byId("hours-message"), "Seleccioná un empleado.", true);
      return;
    }
    if (!Number.isFinite(hours) || hours <= 0 || Math.round(hours * 100) !== hours * 100) {
      showMessage(byId("hours-message"), "Ingresá una cantidad positiva con hasta dos decimales.", true);
      return;
    }

    if (state.mode === "demo") {
      var current = Number(state.balances[employeeId] || 0);
      var next = kind === "ACUMULACION" ? current + hours : current - hours;
      if (next < 0) {
        showMessage(byId("hours-message"), "La devolución supera las horas disponibles.", true);
        return;
      }
      state.balances[employeeId] = roundHours(next);
      state.movements.unshift({
        id: "demo-" + Date.now(),
        empleadoId: employeeId,
        empleadoNombre: employee.nombre,
        tipo: kind,
        horas: hours,
        saldoResultante: state.balances[employeeId],
        detalle: detail,
        fecha: new Date().toISOString()
      });
      saveDemoState();
      byId("movement-hours").value = "";
      byId("movement-note").value = "";
      render();
      showMessage(byId("hours-message"), kind === "DEVOLUCION" ? "Devolución registrada y descontada del saldo." : "Horas acumuladas correctamente.");
      return;
    }

    var submitButton = event.submitter;
    setBusy(submitButton, true, "Guardando…");
    fetchJson("/api/movements", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        empleado_id: employeeId,
        tipo: kind,
        horas: hours,
        detalle: detail
      })
    }).then(function () {
      byId("movement-hours").value = "";
      byId("movement-note").value = "";
      return loadBackendState();
    }).then(render).then(function () {
      showMessage(byId("hours-message"), kind === "DEVOLUCION" ? "Devolución registrada y descontada del saldo." : "Horas acumuladas correctamente.");
    }).catch(function (error) {
      showMessage(byId("hours-message"), error.message || "No se pudo registrar el movimiento.", true);
    }).then(function () {
      setBusy(submitButton, false);
    });
  }

  function registerAttendance(event) {
    event.preventDefault();
    var employeeId = byId("attendance-employee").value;
    var employee = state.employees.find(function (item) { return item.id === employeeId; });
    if (!employee) {
      showMessage(byId("attendance-message"), "Seleccioná un empleado.", true);
      return;
    }

    var entry = {
      empleadoId: employee.id,
      empleadoNombre: employee.nombre,
      estado: byId("attendance-status").value,
      fecha: byId("attendance-date").value
    };

    if (state.mode === "demo") {
      entry.id = "demo-a-" + Date.now();
      state.attendance.unshift(entry);
      saveDemoState();
      showMessage(byId("attendance-message"), "Asistencia guardada en esta demo para " + employee.nombre + ".");
      return;
    }

    var submitButton = event.submitter || byId("attendance-form").querySelector("[type=submit]");
    setBusy(submitButton, true, "Guardando…");
    fetchJson("/api/attendance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        empleado_id: employee.id,
        estado: entry.estado,
        fecha: entry.fecha
      })
    }).then(function () {
      showMessage(byId("attendance-message"), "Asistencia guardada para " + employee.nombre + ".");
    }).catch(function (error) {
      showMessage(byId("attendance-message"), "No se pudo guardar la asistencia: " + error.message, true);
    }).then(function () {
      setBusy(submitButton, false);
    });
  }

  function formatHours(value) {
    return Number(value || 0).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " h";
  }

  function roundHours(value) {
    return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
  }

  function formatDate(value) {
    var date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) {
      return "—";
    }
    return new Intl.DateTimeFormat("es-AR", { dateStyle: "short", timeStyle: "short" }).format(date);
  }

  // ---------- Cálculo a partir de las planillas reales ----------
  var currentSheet = null;
  var currentResults = [];

  function getSheets() {
    return (window.PLANILLAS || []).slice().sort(function (a, b) { return a.fecha < b.fecha ? -1 : 1; });
  }

  function toMinutes(hhmm) {
    var parts = hhmm.split(":");
    return Number(parts[0]) * 60 + Number(parts[1]);
  }

  // Lunes de la semana (la semana va de lunes a domingo).
  function weekKey(fecha) {
    var d = new Date(fecha + "T12:00:00");
    var day = (d.getDay() + 6) % 7;
    d.setDate(d.getDate() - day);
    return d.toISOString().slice(0, 10);
  }

  // Regla de franco: el primer día sin registro de la semana es el franco (neutro);
  // los siguientes días vacíos de esa misma semana son faltas sin aviso.
  function isFranco(legajo, sheet) {
    var wk = weekKey(sheet.fecha);
    var blanks = getSheets().filter(function (s) {
      return weekKey(s.fecha) === wk && s.noVisibles.indexOf(legajo) === -1 && !s.registros[legajo];
    });
    return blanks.length > 0 && blanks[0].fecha === sheet.fecha;
  }

  function computeSheet(sheet) {
    var rows = [];
    (window.EMPLEADOS_LOCAL || []).forEach(function (emp) {
      if (sheet.noVisibles.indexOf(emp.legajo) !== -1) return;
      var raw = sheet.registros[emp.legajo];
      var row = { legajo: emp.legajo, nombre: emp.nombre, jornada: emp.jornada, entrada: "—", salida: "—" };
      var nov = window.NOVEDADES || { licencias: {}, extrasPagadas: {} };
      if (!raw && nov.licencias[emp.legajo]) {
        row.estado = "Médico"; row.horasTrabajadas = 0; row.diferencia = 0;
        row.observacion = nov.licencias[emp.legajo] + ": ausencia justificada, no descuenta horas.";
      } else if (!raw) {
        if (isFranco(emp.legajo, sheet)) {
          row.estado = "Franco"; row.horasTrabajadas = 0; row.diferencia = 0;
          row.observacion = "Renglón vacío: primer día libre de la semana, se toma como franco.";
        } else {
          row.estado = "Falta sin aviso"; row.horasTrabajadas = 0; row.diferencia = -emp.jornada;
          row.observacion = "Sin registro y ya tuvo franco esta semana. Descuenta " + emp.jornada + " h.";
        }
      } else {
        var parts = raw.split("-");
        row.entrada = parts[0];
        row.estado = "Presente";
        if (!parts[1]) {
          row.horasTrabajadas = emp.jornada; row.diferencia = 0;
          row.observacion = "Olvidó firmar la salida: se computa la jornada de contrato.";
        } else {
          row.salida = parts[1];
          var mins = toMinutes(parts[1]) - toMinutes(parts[0]);
          if (mins < 0) mins += 24 * 60; // turno que cruza medianoche
          row.horasTrabajadas = roundHours(mins / 60);
          row.diferencia = roundHours(row.horasTrabajadas - emp.jornada);
          row.observacion = row.diferencia > 0 ? "Horas a favor (+" + row.diferencia + " h)."
            : row.diferencia < 0 ? "Horas en contra (" + row.diferencia + " h)." : "Jornada exacta.";
          if (row.diferencia > 0 && nov.extrasPagadas[emp.legajo]) {
            row.observacion = "Horas extra pagadas (+" + row.diferencia + " h). " + nov.extrasPagadas[emp.legajo] + ". No van al banco.";
            row.extraPagada = row.diferencia;
            row.diferencia = 0;
          }
        }
      }
      rows.push(row);
    });
    return rows;
  }

  // Registro de horas extra que se pagan aparte (para controlar el pago).
  function renderPaidExtras() {
    var body = byId("paid-extras-body");
    if (!body) return;
    body.replaceChildren();
    var total = 0;
    getSheets().forEach(function (sheet) {
      computeSheet(sheet).forEach(function (row) {
        if (!row.extraPagada) return;
        total += row.extraPagada;
        var tr = document.createElement("tr");
        tr.append(
          createCell(sheet.titulo),
          createCell(row.nombre, "cell-strong"),
          createCell(row.entrada + " – " + row.salida, "num"),
          createCell(formatHours(row.horasTrabajadas), "num"),
          createCell(formatHours(row.jornada), "num"),
          createCell("+" + formatHours(row.extraPagada), "num delta-positive")
        );
        body.appendChild(tr);
      });
    });
    byId("paid-extras-total").textContent = formatHours(roundHours(total));
  }

  function fillSheetSelect() {
    renderPaidExtras();
    var select = byId("sheet-select");
    select.replaceChildren();
    getSheets().forEach(function (sheet) {
      var opt = document.createElement("option");
      opt.value = sheet.fecha;
      opt.textContent = sheet.titulo;
      select.appendChild(opt);
    });
    loadRealSheet();
  }

  function loadRealSheet() {
    var fecha = byId("sheet-select").value;
    currentSheet = getSheets().find(function (s) { return s.fecha === fecha; }) || null;
    if (!currentSheet) return;
    byId("img-step-1").src = currentSheet.foto;
    byId("vision-results-title").textContent = "Resultados · " + currentSheet.titulo;
    byId("vision-pipeline-display").classList.remove("hidden");
    byId("vision-results-table").classList.add("hidden");
    byId("vision-summary").classList.add("hidden");
    showMessage(byId("vision-message"), "Planilla " + currentSheet.titulo + " cargada. Elegí “Procesar planilla”.");
  }

  function handleCustomSheetUpload(event) {
    var file = event.target.files && event.target.files[0];
    if (!file) return;
    if (!/^image\//.test(file.type)) {
      event.target.value = "";
      showMessage(byId("vision-message"), "“" + file.name + "” no es una imagen. Subí una foto en JPG o PNG.", true);
      return;
    }
    var reader = new FileReader();
    reader.onload = function (e) {
      byId("img-step-1").src = e.target.result;
      byId("vision-pipeline-display").classList.remove("hidden");
      showMessage(byId("vision-message"), "Foto “" + file.name + "” cargada. Elegí “Procesar planilla” para ver el resultado.");
    };
    reader.onerror = function () {
      showMessage(byId("vision-message"), "No se pudo leer “" + file.name + "”. Probá con otra foto.", true);
    };
    reader.readAsDataURL(file);
  }

  function createBadge(text, tone) {
    var badge = document.createElement("span");
    badge.className = "badge badge-" + tone;
    badge.textContent = text;
    return badge;
  }

  // Tono visual por estado de asistencia (siempre acompañado del texto).
  function attendanceTone(estado) {
    if (estado === "Presente") return "success";
    if (estado === "Falta sin aviso") return "danger";
    if (estado === "Falta con aviso" || estado === "Médico") return "warning";
    return "neutral"; // Franco, Vacaciones
  }

  function formatSignedHours(value) {
    var number = Number(value || 0);
    var sign = number > 0 ? "+" : number < 0 ? "−" : "";
    return sign + formatHours(Math.abs(number));
  }

  function createCell(text, className) {
    var cell = document.createElement("td");
    if (className) cell.className = className;
    cell.textContent = text;
    return cell;
  }

  function processVisionSheet() {
    if (!currentSheet) return;
    currentResults = computeSheet(currentSheet);
    byId("vision-pipeline-display").classList.remove("hidden");
    byId("vision-results-table").classList.remove("hidden");
    byId("vision-summary").classList.remove("hidden");

    var tbody = byId("vision-results-body");
    tbody.replaceChildren();

    currentResults.forEach(function (row) {
      var tr = document.createElement("tr");
      var status = document.createElement("td");
      status.appendChild(createBadge(row.estado, attendanceTone(row.estado)));
      var deltaClass = "num " + (row.diferencia > 0 ? "delta-positive" : row.diferencia < 0 ? "delta-negative" : "");
      tr.append(
        createCell(row.legajo, "legajo"),
        createCell(row.nombre, "cell-strong"),
        status,
        createCell(formatHours(row.jornada), "num"),
        createCell(row.entrada, "num"),
        createCell(row.salida, "num"),
        createCell(formatHours(row.horasTrabajadas), "num"),
        createCell(formatSignedHours(row.diferencia), deltaClass),
        createCell(row.observacion, "wrap")
      );
      tbody.appendChild(tr);
    });

    var presentes = currentResults.filter(function (row) { return row.estado === "Presente"; }).length;
    var faltas = currentResults.filter(function (row) { return row.estado === "Falta sin aviso"; }).length;
    byId("v-count").textContent = String(currentResults.length);
    byId("v-present").textContent = String(presentes);
    byId("v-absent").textContent = String(faltas);

    var status = byId("vision-status-msg");
    status.replaceChildren();
    var lead = document.createElement("p");
    var strong = document.createElement("strong");
    strong.textContent = "Resultados calculados desde la planilla.";
    lead.append(strong, " " + currentSheet.titulo + ". Revisalos contra la foto antes de aplicarlos al banco de horas.");
    status.appendChild(lead);

    // La próxima acción principal pasa a ser "Aplicar".
    byId("process-vision-btn").classList.replace("button-primary", "button-secondary");
    byId("process-vision-btn").textContent = "Volver a procesar";

    showMessage(byId("vision-message"), currentResults.length + " empleados calculados según su jornada (8 h o 5 h).");
  }

  function applySheet(sheet) {
    state.appliedSheets = state.appliedSheets || [];
    if (state.appliedSheets.indexOf(sheet.fecha) !== -1) return false;
    var dateStr = sheet.fecha;
    computeSheet(sheet).forEach(function (row) {
      var emp = state.employees.find(function (e) { return e.id === "emp-" + row.legajo; });
      if (!emp) {
        emp = { id: "emp-" + row.legajo, legajo: row.legajo, nombre: row.nombre, jornada: row.jornada };
        state.employees.push(emp);
        state.balances[emp.id] = 0;
      }
      var currentBal = Number(state.balances[emp.id] || 0);
      var detalle = sheet.titulo + ": " + row.observacion;
      if (row.extraPagada) {
        // Se registra para control de pago, pero no modifica el saldo del banco.
        state.movements.unshift({ id: "ext-" + dateStr + "-" + row.legajo, empleadoId: emp.id, empleadoNombre: emp.nombre,
          tipo: "EXTRA_PAGADA", horas: row.extraPagada, saldoResultante: currentBal, detalle: detalle, fecha: dateStr + "T22:00:00" });
      }
      if (row.diferencia > 0) {
        var newBal = roundHours(currentBal + row.diferencia);
        state.balances[emp.id] = newBal;
        state.movements.unshift({ id: "mov-" + dateStr + "-" + row.legajo, empleadoId: emp.id, empleadoNombre: emp.nombre,
          tipo: "ACUMULACION", horas: row.diferencia, saldoResultante: newBal, detalle: detalle, fecha: dateStr + "T22:00:00" });
      } else if (row.diferencia < 0) {
        // El saldo nunca puede quedar negativo: se descuenta hasta lo disponible.
        var toDeduct = roundHours(Math.min(currentBal, Math.abs(row.diferencia)));
        var resultingBal = roundHours(currentBal - toDeduct);
        state.balances[emp.id] = resultingBal;
        if (toDeduct > 0) {
          state.movements.unshift({ id: "mov-" + dateStr + "-" + row.legajo, empleadoId: emp.id, empleadoNombre: emp.nombre,
            tipo: "DEVOLUCION", horas: toDeduct, saldoResultante: resultingBal, detalle: detalle, fecha: dateStr + "T22:00:00" });
        }
      }
      state.attendance.unshift({ id: "att-" + dateStr + "-" + row.legajo, empleadoId: emp.id, empleadoNombre: emp.nombre,
        estado: row.estado, fecha: dateStr });
    });
    state.appliedSheets.push(sheet.fecha);
    return true;
  }

  function finishApply(message) {
    if (state.mode === "demo") saveDemoState();
    render();
    showMessage(byId("vision-message"), message);
  }

  function applyVisionResultsToBank() {
    if (!currentSheet) return;
    if (!applySheet(currentSheet)) {
      showMessage(byId("vision-message"), "La planilla " + currentSheet.titulo + " ya fue aplicada; no se suma dos veces.", true);
      return;
    }
    finishApply("Planilla " + currentSheet.titulo + " aplicada al banco de horas y a la asistencia.");
  }

  function applyAllSheets() {
    var count = 0;
    getSheets().forEach(function (sheet) { if (applySheet(sheet)) count += 1; });
    finishApply(count ? count + " planillas aplicadas en orden de fecha." : "Todas las planillas ya estaban aplicadas.");
  }

  document.addEventListener("DOMContentLoaded", initialize);
}());
