const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const typescript = require("../web/node_modules/typescript");

const sourcePath = path.join(__dirname, "../web/src/lib/spire-engine.ts");
const engineModule = new Module(sourcePath, module);
engineModule._compile(typescript.transpileModule(readFileSync(sourcePath, "utf8"), {
  compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2020 },
}).outputText, sourcePath);
const engine = engineModule.exports;
const effectsPath = path.join(__dirname, "../web/src/lib/spire-vfx.ts");
const effectsModule = new Module(effectsPath, module);
effectsModule._compile(typescript.transpileModule(readFileSync(effectsPath, "utf8"), {
  compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2020 },
}).outputText, effectsPath);

function champion(name = "Isaac Newton") {
  return { card_key: name, rarity: "UR", stars: 0, entity: { id: name, name, name_en: name } };
}

function combat() {
  const initial = engine.startSpireRun(champion());
  const blessed = engine.chooseNeowBlessing(initial, "neow_gold");
  return engine.enterMapNode(blessed, blessed.mapNodes.find((node) => node.row === 1).id);
}

function card(effects = {}, properties = {}) {
  return { uid: "test-card", name: "测试", name_en: "Test", kind: "attack", cost: 1,
    desc: "", desc_en: "", effects, ...properties };
}

function plainEnemy() {
  const enemy = engine.spawnEncounter(1, "normal")[0];
  return { ...enemy, hp: 100, maxHp: 100, block: 0, weak: 0, vulnerable: 0,
    powers: { artifact: 0, platedArmor: 0, metallicize: 0, thorns: 0, ritual: 0, enrage: 0 } };
}

function fightWith(playedCard, enemy = plainEnemy()) {
  return { ...combat(), enemies: [enemy], selectedEnemyId: enemy.id, relics: [],
    hand: [playedCard], drawPile: [], discardPile: [], exhaustPile: [] };
}

function withSeed(seed, callback) {
  const originalRandom = Math.random;
  let state = seed;
  Math.random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  try {
    return callback();
  } finally {
    Math.random = originalRandom;
  }
}

test("all four classes start with four strikes, four guards and two signature cards", () => {
  for (const [name, archetype] of [["lim_newton", "gravity"], ["lim_curie", "doom"], ["lim_davinci", "summon"], ["lim_turing", "cipher"]]) {
    const run = engine.startSpireRun(champion(name));
    assert.equal(run.classProfile.archetype, archetype);
    assert.equal(run.deck.length, 10);
    assert.equal(run.deck.filter((entry) => entry.effects.damage === 6 && Object.keys(entry.effects).length === 1).length, 4);
    assert.equal(run.deck.filter((entry) => entry.effects.block === 5 && Object.keys(entry.effects).length === 1).length, 4);
    assert.equal(new Set(run.deck.map((entry) => entry.uid)).size, 10);
  }
});

test("SSR has a complete starter deck with visible rarity differences at equal level", () => {
  const legendary = champion("lim_newton");
  const elite = { ...legendary, rarity: "SSR" };
  const standard = engine.startSpireRun(legendary);
  const transition = engine.startSpireRun(elite);
  assert.equal(transition.deck.length, 10);
  assert.equal(transition.maxHp, 64);
  assert.equal(standard.maxHp, 78);
  assert.equal(transition.deck[0].effects.damage, 5);
  assert.equal(transition.deck[4].effects.block, 4);
  assert.match(transition.deck[0].desc_en, /5 damage/);
  assert.match(transition.deck[4].desc_en, /4 Block/);
  assert.match(engine.previewUpgradedCard(transition.deck[0]).desc_en, /7 damage/);
  assert.equal(standard.deck[0].effects.damage, 6);
  assert.equal(standard.deck[4].effects.block, 5);
  assert.ok(transition.deck.every((card) => card.ownerRarity === "SSR"));
  assert.ok(transition.relics.some((relic) => relic.id === transition.classProfile.startingRelic.id));
  assert.equal(engine.urLevelUpCost(1, "SSR"), 3);
  assert.equal(engine.urLevelUpCost(2, "SSR"), 5);
  assert.equal(engine.urLevelUpCost(1, "UR"), 5);
  for (const rarity of ["N", "R", "SR"]) {
    assert.throws(() => engine.startSpireRun({ ...legendary, rarity }), /SSR and UR/);
  }
});

test("campfire, blessing and event upgrades keep descriptions equal to actual effects", () => {
  const run = engine.startSpireRun({ ...champion("lim_newton"), rarity: "SSR" });
  const campfire = engine.chooseCampfireAction({ ...run, phase: "campfire" }, "upgrade", run.deck[0].uid);
  const blessing = engine.chooseNeowBlessing(run, "neow_forge");
  const event = engine.resolveEventChoice({ ...run, phase: "event", activeEvent: { id: "forge" } }, "forge_two");
  for (const [upgraded, count] of [[campfire, 1], [blessing, 2], [event, 2]]) {
    const cards = upgraded.deck.filter((card) => card.upgraded);
    assert.equal(cards.length, count);
    for (const card of cards) {
      assert.deepEqual(card, engine.previewUpgradedCard(run.deck.find((original) => original.uid === card.uid)));
    }
  }
  assert.equal(run.deck[0].upgraded, undefined);
  assert.equal(run.deck[0].effects.damage, 5);
});

test("hero preview and run use the same two personal skills and scaled combat numbers", () => {
  const hero = champion("lim_newton");
  hero.entity.skills = {
    normal: { name: "棱镜", name_en: "Prism", cost: 1, kind: "attack", effects: { damage: 11, vulnerable: 2 } },
    special: { name: "引力", name_en: "Gravity", cost: 2, kind: "burst", effects: { aoe_damage: 22, weak: 2 } },
  };
  const initial = engine.startSpireRun(hero);
  const buffs = { ...initial.collectionBuffs, hp_pct: 10, atk_pct: 12, block_pct: 8 };
  const preview = engine.getSpireChampionPreview(hero, 6, buffs);
  const run = engine.startSpireRun(hero, { urLevel: 6, collectionBuffs: buffs });
  assert.equal(preview.maxHp, run.maxHp);
  assert.equal(preview.strikeDamage, run.deck[0].effects.damage);
  assert.equal(preview.guardBlock, run.deck[4].effects.block);
  assert.deepEqual(preview.signatureCards.map((card) => card.effects), run.deck.slice(8).map((card) => card.effects));
  assert.deepEqual(run.deck.slice(8).map((card) => card.name_en), ["Prism", "Gravity"]);
  const elite = engine.startSpireRun({ ...hero, rarity: "SSR" }, { urLevel: 6, collectionBuffs: buffs });
  assert.ok(run.maxHp > elite.maxHp);
  assert.ok(run.deck[8].effects.damage > elite.deck[8].effects.damage);
  assert.ok(run.deck[9].effects.aoe_damage > elite.deck[9].effects.aoe_damage);
});

test("special card descriptions update effect numbers while preserving rule constants", () => {
  const profile = engine.UR_CLASS_PROFILES.summon;
  const guard = { ...profile.starterCards[8], uid: "guard" };
  const upgraded = engine.previewUpgradedCard(guard);
  assert.match(upgraded.desc, /召唤 \+8/);
  assert.match(upgraded.desc_en, /Summon \+8 Construct HP/);
  assert.match(upgraded.desc_en, /7 Block/);
  const scaling = { ...engine.UR_CLASS_PROFILES.gravity.classDraftPool[0], uid: "scaling" };
  const scaled = engine.previewUpgradedCard(scaling);
  assert.match(scaled.desc_en, /8 damage \+4/);
  assert.match(scaled.desc, /8 点伤害/);
  assert.match(scaled.desc, /起手 5 张/);
});

test("500 seeded maps have reachable rooms, non-crossing routes and a reachable boss", () => {
  for (let seed = 1; seed <= 500; seed++) {
    const nodes = withSeed(seed, () => engine.generateActMap(1 + seed % 6, seed % 11));
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const starts = nodes.filter((node) => node.row === 1).map((node) => node.id);
    assert.equal(engine.getDownstreamReachableIds(nodes, starts).size, nodes.length);
    const boss = nodes.find((node) => node.type === "boss");
    assert.equal(boss.row, engine.ACT_MAP_TOTAL_ROWS);
    for (const node of nodes) {
      assert.ok(engine.getDownstreamReachableIds(nodes, [node.id]).has(boss.id));
      if (node.row === 6) assert.equal(node.type, "treasure");
      if (node.row === 11) assert.equal(node.type, "campfire");
      for (const nextId of node.nextIds) {
        const target = byId.get(nextId);
        assert.equal(target.row, node.row + 1);
        for (const other of nodes.filter((candidate) => candidate.row === node.row && candidate.col > node.col)) {
          for (const otherId of other.nextIds) assert.ok(target.col <= byId.get(otherId).col);
        }
      }
    }
  }
});

test("only connected next rooms are selectable, and rooms cannot be replayed", () => {
  const run = engine.chooseNeowBlessing(engine.startSpireRun(champion()), "neow_gold");
  assert.equal(engine.enterMapNode(run, run.mapNodes.find((node) => node.row === 5).id), run);
  const firstId = [...engine.getSelectableMapNodeIds(run)][0];
  const entered = engine.enterMapNode(run, firstId);
  assert.equal(entered.phase, "combat");
  assert.equal(engine.enterMapNode(entered, firstId), entered);
  const map = engine.returnToMapOrNextAct({ ...entered, phase: "reward" });
  assert.ok(!engine.getSelectableMapNodeIds(map).has(firstId));
});

test("Ascension adds wounds, potion scarcity and an unremovable curse", () => {
  const standard = engine.startSpireRun(champion());
  const hard = engine.startSpireRun(champion(), { ascension: 10 });
  assert.equal(hard.hp, Math.round(standard.maxHp * 0.85));
  assert.equal(hard.maxPotions, 2);
  assert.equal(hard.deck.length, 11);
  assert.ok(hard.deck.some((entry) => entry.cannotRemove && entry.unplayable && entry.ethereal));
  const normalEnemy = withSeed(50, () => engine.spawnEncounter(1, "normal", 0))[0];
  const hardEnemy = withSeed(50, () => engine.spawnEncounter(1, "normal", 10))[0];
  assert.ok(hardEnemy.hp > normalEnemy.hp);
  assert.ok(hardEnemy.intent.value > normalEnemy.intent.value);
  assert.ok(engine.spawnEncounter(37, "normal")[0].maxHp > normalEnemy.maxHp);
});

test("a drawing card stays in play until its draw resolves", () => {
  const drawCard = card({ draw: 2 }, { kind: "utility" });
  const state = fightWith(drawCard);
  const next = engine.playSpireCard(state, drawCard.uid);
  assert.equal(next.hand.length, 0);
  assert.equal(next.discardPile.length, 1);
  assert.equal(next.cardsDrawnThisTurn, state.cardsDrawnThisTurn);
});

test("multi-hit telemetry reports each blocked hit without mutating input", () => {
  const attack = card({ damage: 6, hits: 3 });
  const enemy = { ...plainEnemy(), block: 8 };
  const state = fightWith(attack, enemy);
  const snapshot = JSON.stringify(state);
  const next = engine.playSpireCard(state, attack.uid);
  assert.deepEqual(next.lastPlayTelemetry.hits.map((hit) => [hit.damage, hit.blocked]), [[0, 6], [4, 2], [6, 0]]);
  assert.equal(next.enemies[0].hp, 90);
  assert.equal(JSON.stringify(state), snapshot);
});

test("Artifact absorbs one debuff and leaves the following debuff intact", () => {
  const debuff = card({ weak: 2, vulnerable: 2 }, { kind: "control" });
  const enemy = plainEnemy();
  enemy.powers.artifact = 1;
  const next = engine.playSpireCard(fightWith(debuff, enemy), debuff.uid);
  assert.equal(next.enemies[0].weak, 0);
  assert.equal(next.enemies[0].vulnerable, 2);
  assert.equal(next.enemies[0].powers.artifact, 0);
});

test("lethal Thorns ends the run even when the same attack kills the last foe", () => {
  const attack = card({ damage: 20 });
  const enemy = { ...plainEnemy(), hp: 10 };
  enemy.powers.thorns = 4;
  const state = { ...fightWith(attack, enemy), hp: 3, block: 0 };
  const next = engine.playSpireCard(state, attack.uid);
  assert.equal(next.hp, 0);
  assert.equal(next.phase, "defeat");
  assert.equal(next.spoils, null);
  assert.equal(engine.finishEnemyTurnAndDraw(next), next);
});

test("fatal Thorns stops a multi-hit card before its healing effect", () => {
  const attack = card({ damage: 2, hits: 3, heal: 10 });
  const enemy = plainEnemy();
  enemy.powers.thorns = 4;
  const next = engine.playSpireCard({ ...fightWith(attack, enemy), hp: 3, block: 0 }, attack.uid);
  assert.equal(next.hp, 0);
  assert.equal(next.phase, "defeat");
  assert.equal(next.lastPlayTelemetry.hits.length, 1);
});

test("Time Warp locks free cards and potions until the next player turn", () => {
  const freeCard = card({}, { cost: 0, kind: "utility" });
  const enemy = plainEnemy();
  enemy.powers.timeWarpLimit = 12;
  enemy.powers.timeWarpCount = 11;
  const state = fightWith(freeCard, enemy);
  const next = engine.playSpireCard(state, freeCard.uid);
  assert.ok(next.lastPlayTelemetry.timeWarpTriggered);
  assert.ok(next.turnForcedEnded);
  assert.equal(engine.isCardPlayable(freeCard, next), false);
  assert.equal(engine.playSpireCard({ ...next, hand: [freeCard] }, freeCard.uid).cardsPlayedThisTurn, next.cardsPlayedThisTurn);
  assert.equal(engine.drinkSpirePotion(next, next.potions[0].uid), next);
  const nextTurn = engine.finishEnemyTurnAndDraw(engine.discardHandForEnemyTurn(next));
  assert.equal(nextTurn.turnForcedEnded, false);
  assert.equal(nextTurn.energy, nextTurn.maxEnergy);
});

test("end-turn Burn can kill the hero before any enemy acts", () => {
  const state = { ...fightWith(engine.makeStatusCard("burn")), hp: 2, block: 0 };
  const next = engine.discardHandForEnemyTurn(state);
  assert.equal(next.phase, "defeat");
  assert.equal(next.hp, 0);
  assert.equal(engine.resolveSingleEnemyTurn(next, 0).outcome, null);
  assert.equal(engine.finishEnemyTurnAndDraw(next), next);
});

test("Ethereal cards exhaust while ordinary cards discard at turn end", () => {
  const burn = engine.makeStatusCard("burn");
  const dazed = engine.makeStatusCard("dazed");
  const next = engine.discardHandForEnemyTurn({ ...combat(), hand: [burn, dazed], block: 2, hp: 20 });
  assert.equal(next.hp, 19);
  assert.ok(next.exhaustPile.some((entry) => entry.uid === dazed.uid));
  assert.ok(next.discardPile.some((entry) => entry.uid === burn.uid));
});

test("Void drains energy when drawn and hand size cannot exceed ten", () => {
  const drawCard = card({ draw: 20 }, { kind: "utility", cost: 0 });
  const state = { ...fightWith(drawCard), drawPile: [engine.makeStatusCard("void"),
    ...Array.from({ length: 15 }, (_, index) => card({}, { uid: `other-${index}` }))] };
  const next = engine.playSpireCard(state, drawCard.uid);
  assert.equal(next.hand.length, 10);
  assert.equal(next.energy, state.energy - 1);
  assert.equal(next.lastPlayTelemetry.voidEnergyLost, 1);
});

test("a potion-triggered phase shift preserves the previous state's discard pile", () => {
  const enemy = { ...plainEnemy(), hp: 51 };
  enemy.powers.corrosiveSplit = true;
  const fire = { ...engine.POTION_CATALOG.find((potion) => potion.id === "fire"), uid: "fire-test" };
  const state = { ...fightWith(card(), enemy), potions: [fire] };
  const snapshot = JSON.stringify(state);
  const next = engine.drinkSpirePotion(state, fire.uid);
  assert.equal(next.discardPile.length, 1);
  assert.equal(JSON.stringify(state), snapshot);
});

test("Doom at the HP threshold executes the target and grants one reward", () => {
  const doom = card({ doom: 20 }, { kind: "control" });
  const next = engine.playSpireCard(fightWith(doom, { ...plainEnemy(), hp: 20 }), doom.uid);
  assert.equal(next.phase, "reward");
  assert.ok(next.lastPlayTelemetry.hits.some((hit) => hit.doomKill));
  assert.equal(engine.finishEnemyTurnAndDraw(next), next);
});

test("incoming damage skips doomed foes and keeps Burn damage away from the summon", () => {
  const enemy = plainEnemy();
  enemy.doom = enemy.hp;
  const state = { ...fightWith(engine.makeStatusCard("burn"), enemy), block: 0, summonHp: 10 };
  assert.deepEqual(engine.estimateIncomingEnemyDamage(state), { rawTotal: 3, unblockedHpLoss: 3 });
});

function mockCanvasWindow(reducedMotion) {
  const frames = new Map();
  let sequence = 0;
  const context = new Proxy({}, { get: (_, property) => {
    if (String(property).startsWith("create")) return () => ({ addColorStop() {} });
    return () => {};
  } });
  return {
    canvas: { width: 900, height: 380, getContext: () => context,
      getBoundingClientRect: () => ({ width: 900, height: 380 }) },
    frames,
    window: { devicePixelRatio: 1, matchMedia: () => ({ matches: reducedMotion }),
      requestAnimationFrame: (callback) => { frames.set(++sequence, callback); return sequence; },
      cancelAnimationFrame: (identifier) => frames.delete(identifier) },
  };
}

function drainAnimationFrames(frames) {
  const start = performance.now();
  for (let frame = 1; frame < 200 && frames.size; frame++) {
    const callbacks = [...frames.values()];
    frames.clear();
    callbacks.forEach((callback) => callback(start + frame * 16));
  }
}

test("VFX sleeps when idle, wakes for a hit, stops afterwards and stays stopped after disposal", (context) => {
  const originalWindow = global.window;
  context.after(() => { global.window = originalWindow; });
  const mock = mockCanvasWindow(false);
  global.window = mock.window;
  const effects = effectsModule.exports.mountSpireVfxCanvas(mock.canvas);
  assert.equal(mock.frames.size, 0);
  effects.play("slash", 0.7, 0.5);
  assert.equal(mock.frames.size, 1);
  drainAnimationFrames(mock.frames);
  assert.equal(mock.frames.size, 0);
  effects.destroy();
  effects.play("heavy", 0.7, 0.5);
  effects.floatText("10", 0.7, 0.4, "white");
  assert.equal(mock.frames.size, 0);
});

test("reduced motion suppresses particle bursts while retaining damage feedback", (context) => {
  const originalWindow = global.window;
  context.after(() => { global.window = originalWindow; });
  const mock = mockCanvasWindow(true);
  global.window = mock.window;
  const effects = effectsModule.exports.mountSpireVfxCanvas(mock.canvas);
  effects.play("heavy", 0.7, 0.5);
  assert.equal(mock.frames.size, 0);
  effects.floatText("10", 0.7, 0.4, "white");
  assert.equal(mock.frames.size, 1);
  drainAnimationFrames(mock.frames);
  assert.equal(mock.frames.size, 0);
});
