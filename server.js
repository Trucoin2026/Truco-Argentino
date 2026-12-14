const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const crypto = require("crypto");
const path = require("path");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

const partidas = new Map();

const PALOS = ["espadas", "bastos", "oros", "copas"];
const NOMBRES_SVG = {
  espadas: "swords",
  bastos: "clubs",
  oros: "coins",
  copas: "cups"
};

function crearMazo() {
  const mazo = [];
  for (const palo of PALOS) {
    for (const numero of [1, 2, 3, 4, 5, 6, 7, 10, 11, 12]) {
      const numStr = String(numero).padStart(2, "0");
      mazo.push({
        id: `${palo}-${numero}`,
        palo,
        numero,
        imagen: `https://raw.githubusercontent.com/gjenkins20/spanish-playing-cards-svg/main/card_${NOMBRES_SVG[palo]}_${numStr}.svg`
      });
    }
  }
  return mazo;
}

function mezclar(arr) {
  const copia = [...arr];
  for (let i = copia.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copia[i], copia[j]] = [copia[j], copia[i]];
  }
  return copia;
}

function fuerza(carta) {
  const { numero: n, palo: p } = carta;
  if (n === 1 && p === "espadas") return 14;
  if (n === 1 && p === "bastos") return 13;
  if (n === 7 && p === "espadas") return 12;
  if (n === 7 && p === "oros") return 11;
  if (n === 3) return 10;
  if (n === 2) return 9;
  if (n === 1) return 8;
  if (n === 12) return 7;
  if (n === 11) return 6;
  if (n === 10) return 5;
  if (n === 7) return 4;
  if (n === 6) return 3;
  if (n === 5) return 2;
  return 1;
}

function valorEnvido(carta) {
  return carta.numero >= 10 ? 0 : carta.numero;
}

function calcularEnvido(cartas) {
  let mejor = 0;
  for (let i = 0; i < cartas.length; i++) {
    for (let j = i + 1; j < cartas.length; j++) {
      if (cartas[i].palo === cartas[j].palo) {
        mejor = Math.max(mejor, 20 + valorEnvido(cartas[i]) + valorEnvido(cartas[j]));
      }
    }
  }
  return mejor || Math.max(0, ...cartas.map(valorEnvido));
}

function tieneFlor(cartas) {
  return cartas.length === 3 && cartas.every(c => c.palo === cartas[0].palo);
}

function calcularFlor(cartas) {
  if (!tieneFlor(cartas)) return 0;
  return 20 + cartas.reduce((acc, c) => acc + valorEnvido(c), 0);
}

function revisarFinPartida(p) {
  if (p.puntosJugador >= p.objetivo) {
    p.puntosJugador = p.objetivo;
    p.partidaTerminada = true;
    p.manoTerminada = true;
    p.cantoPendiente = null;
    p.mensaje = "¡GANASTE LA PARTIDA!";
    return true;
  }
  if (p.puntosBot >= p.objetivo) {
    p.puntosBot = p.objetivo;
    p.partidaTerminada = true;
    p.manoTerminada = true;
    p.cantoPendiente = null;
    p.mensaje = "El rival ganó la partida.";
    return true;
  }
  return false;
}

function cerrarMano(p, ganador, pts = null) {
  if (p.manoTerminada) return;
  const puntos = pts ?? p.puntosTruco;
  p.manoTerminada = true;
  p.cantoPendiente = null;

  if (ganador === "jugador") {
    p.puntosJugador += puntos;
    p.mensaje = `Ganaste la mano (+${puntos} ${puntos === 1 ? "punto" : "puntos"}).`;
  } else {
    p.puntosBot += puntos;
    p.mensaje = `El rival ganó la mano (+${puntos} ${puntos === 1 ? "punto" : "puntos"}).`;
  }
  revisarFinPartida(p);
}

function ganadorBaza(cartaJ, cartaB, manoRonda) {
  const fJ = fuerza(cartaJ);
  const fB = fuerza(cartaB);
  if (fJ > fB) return "jugador";
  if (fB > fJ) return "rival";
  return manoRonda;
}

function revisarBazas(p) {
  const gJ = p.bazas.filter(b => b.ganador === "jugador").length;
  const gB = p.bazas.filter(b => b.ganador === "rival").length;

  if (gJ >= 2) return cerrarMano(p, "jugador");
  if (gB >= 2) return cerrarMano(p, "rival");
  if (p.bazas.length === 3) {
    return cerrarMano(p, gJ > gB ? "jugador" : "rival");
  }
}

function resolverBaza(p) {
  if (p.cartasJugadas.length < 2) return;
  const jug = p.cartasJugadas.find(x => x.jugador === "jugador");
  const bot = p.cartasJugadas.find(x => x.jugador === "rival");
  if (!jug || !bot) return;

  const ganador = ganadorBaza(jug.carta, bot.carta, p.manoInicial);
  p.bazas.push({ ganador, cartas: [jug, bot] });
  p.cartasJugadas = [];

  revisarBazas(p);

  if (!p.manoTerminada) {
    p.turno = ganador;
    p.mensaje = ganador === "jugador" ? "Ganaste la baza. ¡Tu turno!" : "Ganó el rival. Turno rival...";
  }
}

function iniciarMano(p, rotarMano = false) {
  if (p.partidaTerminada) return;
  if (rotarMano) {
    p.manoInicial = p.manoInicial === "jugador" ? "rival" : "jugador";
  }

  const mazo = mezclar(crearMazo());
  p.cartasJugador = mazo.splice(0, 3);
  p.cartasBot = mazo.splice(0, 3);
  p.cartasJugadas = [];
  p.bazas = [];
  p.manoTerminada = false;
  p.cantoPendiente = null;
  p.quienCanto = null;
  p.trucoNivel = 1;
  p.puntosTruco = 1;
  p.quienSubioTruco = null;
  p.envidoCantado = false;
  p.florPendiente = false;
  p.turno = p.manoInicial;

  const florJ = tieneFlor(p.cartasJugador);
  const florB = tieneFlor(p.cartasBot);

  if (p.florHabilitada && florJ && !florB) {
    p.florPendiente = true;
    p.mensaje = "¡Tenés Flor! Podés cantarla.";
  } else if (p.florHabilitada && florB && !florJ) {
    p.puntosBot += 3;
    p.mensaje = "El rival tenía Flor (+3 pts).";
    revisarFinPartida(p);
  } else if (p.florHabilitada && florJ && florB) {
    const ptsJ = calcularFlor(p.cartasJugador);
    const ptsB = calcularFlor(p.cartasBot);
    if (ptsJ >= ptsB) {
      p.puntosJugador += 3;
      p.mensaje = `Flor contra Flor (${ptsJ} a ${ptsB}): sumás 3 pts.`;
    } else {
      p.puntosBot += 3;
      p.mensaje = `Flor contra Flor (${ptsB} a ${ptsJ}): rival suma 3 pts.`;
    }
    revisarFinPartida(p);
  } else {
    p.mensaje = p.turno === "jugador" ? "¡Tu turno!" : "Turno del rival...";
  }

  if (!p.manoTerminada && p.turno === "rival") {
    turnoBot(p);
  }
}

function turnoBot(p) {
  if (p.manoTerminada || p.partidaTerminada) return;

  if (!p.cantoPendiente && p.turno === "rival" && p.trucoNivel < 4 && p.quienSubioTruco !== "rival" && Math.random() < 0.2) {
    p.trucoNivel++;
    p.cantoPendiente = "truco";
    p.quienCanto = "rival";
    const nombres = ["", "", "TRUCO", "RETRUCO", "VALE CUATRO"];
    p.mensaje = `¡El rival te cantó ${nombres[p.trucoNivel]}!`;
    return;
  }

  if (p.turno === "rival" && !p.cantoPendiente && p.cartasBot.length > 0) {
    const ordenadas = [...p.cartasBot].sort((a, b) => fuerza(a) - fuerza(b));
    const jugActual = p.cartasJugadas.find(x => x.jugador === "jugador");
    const elegida = jugActual
      ? (ordenadas.find(c => fuerza(c) > fuerza(jugActual.carta)) || ordenadas[0])
      : ordenadas[Math.min(1, ordenadas.length - 1)];

    p.cartasBot = p.cartasBot.filter(c => c.id !== elegida.id);
    p.cartasJugadas.push({ jugador: "rival", carta: elegida });
    resolverBaza(p);
  }
}

function vista(p) {
  return {
    id: p.id,
    objetivo: p.objetivo,
    florHabilitada: p.florHabilitada,
    florPendiente: p.florPendiente,
    tieneFlor: tieneFlor(p.cartasJugador),
    cartas: p.cartasJugador,
    cartasJugadas: p.cartasJugadas,
    bazas: p.bazas,
    cartasBotRestantes: p.cartasBot.length,
    puntosJugador: p.puntosJugador,
    puntosBot: p.puntosBot,
    turno: p.turno,
    trucoNivel: p.trucoNivel,
    puntosTruco: p.puntosTruco,
    cantoPendiente: p.quienCanto === "rival" ? p.cantoPendiente : null,
    envidoCantado: p.envidoCantado,
    mensaje: p.mensaje,
    manoTerminada: p.manoTerminada,
    partidaTerminada: p.partidaTerminada
  };
}

app.get("/api/salud", (req, res) => res.json({ ok: true }));

app.post("/api/partida/nueva", (req, res) => {
  const objetivo = Number(req.body?.objetivo) === 30 ? 30 : 15;
  const p = {
    id: crypto.randomUUID(),
    objetivo,
    florHabilitada: objetivo === 30,
    manoInicial: "jugador",
    puntosJugador: 0,
    puntosBot: 0,
    cartasJugador: [],
    cartasBot: [],
    cartasJugadas: [],
    bazas: [],
    turno: "jugador",
    trucoNivel: 1,
    puntosTruco: 1,
    quienSubioTruco: null,
    cantoPendiente: null,
    quienCanto: null,
    florPendiente: false,
    envidoCantado: false,
    manoTerminada: false,
    partidaTerminada: false,
    mensaje: "Partida iniciada."
  };
  iniciarMano(p, false);
  partidas.set(p.id, p);
  res.json(vista(p));
});

app.post("/api/partida/:id/siguiente-mano", (req, res) => {
  const p = partidas.get(req.params.id);
  if (!p) return res.status(404).json({ error: "Partida no encontrada." });
  if (p.partidaTerminada) return res.status(400).json({ error: "La partida ya terminó." });
  iniciarMano(p, true);
  res.json(vista(p));
});

app.post("/api/partida/:id/jugar", (req, res) => {
  const p = partidas.get(req.params.id);
  if (!p) return res.status(404).json({ error: "Partida no encontrada." });
  if (p.manoTerminada || p.partidaTerminada || p.cantoPendiente || p.turno !== "jugador") {
    return res.status(400).json({ error: "No podés jugar carta en este momento." });
  }

  const idx = p.cartasJugador.findIndex(c => c.id === req.body?.cartaId);
  if (idx === -1) return res.status(400).json({ error: "Carta inválida." });

  const [carta] = p.cartasJugador.splice(idx, 1);
  p.cartasJugadas.push({ jugador: "jugador", carta });
  resolverBaza(p);

  if (!p.manoTerminada && !p.partidaTerminada && p.turno === "rival") {
    turnoBot(p);
  }
  res.json(vista(p));
});

app.post("/api/partida/:id/truco", (req, res) => {
  const p = partidas.get(req.params.id);
  if (!p) return res.status(404).json({ error: "Partida no encontrada." });
  if (p.manoTerminada || p.partidaTerminada || p.cantoPendiente || p.trucoNivel >= 4 || p.quienSubioTruco === "jugador") {
    return res.status(400).json({ error: "No podés cantar Truco ahora." });
  }

  p.trucoNivel++;
  const acepta = Math.max(0, ...p.cartasBot.map(fuerza)) >= 8 || Math.random() < 0.6;

  if (!acepta) {
    cerrarMano(p, "jugador", p.trucoNivel - 1);
  } else {
    p.puntosTruco = p.trucoNivel;
    p.quienSubioTruco = "jugador";
    p.mensaje = `El rival aceptó (${p.puntosTruco} pts). ¡Tu turno!`;
    if (p.turno === "rival") turnoBot(p);
  }
  res.json(vista(p));
});

app.post("/api/partida/:id/envido", (req, res) => {
  const p = partidas.get(req.params.id);
  if (!p) return res.status(404).json({ error: "Partida no encontrada." });
  if (p.manoTerminada || p.partidaTerminada || p.cantoPendiente || p.envidoCantado || p.bazas.length > 0 || p.florPendiente) {
    return res.status(400).json({ error: "No podés cantar Envido ahora." });
  }

  p.envidoCantado = true;
  const ptsJ = calcularEnvido(p.cartasJugador);
  const ptsB = calcularEnvido(p.cartasBot);
  const acepta = ptsB >= 23 || Math.random() < 0.55;

  if (!acepta) {
    p.puntosJugador += 1;
    p.mensaje = "El rival no quiso el Envido (+1 pt).";
  } else if (ptsJ >= ptsB) {
    p.puntosJugador += 2;
    p.mensaje = `Ganaste el Envido (${ptsJ} vs ${ptsB}, +2 pts).`;
  } else {
    p.puntosBot += 2;
    p.mensaje = `Ganó el rival el Envido (${ptsB} vs ${ptsJ}, +2 pts).`;
  }

  revisarFinPartida(p);
  if (!p.manoTerminada && !p.partidaTerminada && p.turno === "rival") turnoBot(p);
  res.json(vista(p));
});

app.post("/api/partida/:id/flor", (req, res) => {
  const p = partidas.get(req.params.id);
  if (!p) return res.status(404).json({ error: "Partida no encontrada." });
  if (!p.florHabilitada || !tieneFlor(p.cartasJugador) || !p.florPendiente) {
    return res.status(400).json({ error: "No tenés Flor disponible." });
  }

  const ptsJ = calcularFlor(p.cartasJugador);
  const ptsB = calcularFlor(p.cartasBot);
  p.florPendiente = false;

  if (ptsJ >= ptsB) {
    p.puntosJugador += 3;
    p.mensaje = `¡Flor (${ptsJ})! Sumás 3 puntos.`;
  } else {
    p.puntosBot += 3;
    p.mensaje = `Flor del rival (${ptsB}). Suma 3 puntos.`;
  }

  revisarFinPartida(p);
  res.json(vista(p));
});

app.post("/api/partida/:id/responder", (req, res) => {
  const p = partidas.get(req.params.id);
  if (!p) return res.status(404).json({ error: "Partida no encontrada." });
  if (!p.cantoPendiente || p.quienCanto !== "rival") {
    return res.status(400).json({ error: "No hay canto pendiente." });
  }

  const acepta = Boolean(req.body?.acepta);
  p.cantoPendiente = null;
  p.quienCanto = null;

  if (!acepta) {
    cerrarMano(p, "rival", p.trucoNivel - 1);
  } else {
    p.puntosTruco = p.trucoNivel;
    p.quienSubioTruco = "jugador";
    p.mensaje = `Aceptaste (${p.puntosTruco} pts). ¡Tu turno!`;
    if (p.turno === "rival") turnoBot(p);
  }
  res.json(vista(p));
});

app.post("/api/partida/:id/mazo", (req, res) => {
  const p = partidas.get(req.params.id);
  if (!p) return res.status(404).json({ error: "Partida no encontrada." });
  if (p.manoTerminada || p.partidaTerminada) {
    return res.status(400).json({ error: "La mano ya terminó." });
  }
  cerrarMano(p, "rival", Math.max(1, p.puntosTruco));
  res.json(vista(p));
});

io.on("connection", socket => {
  console.log("Conectado:", socket.id);
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`TRUCOIN activo en puerto ${PORT}`);
});
       
