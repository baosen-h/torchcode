"use client";

import React, { useEffect, useRef } from "react";
import type { MapNodeType, SpireDeckCard, SpireEnemy } from "@/lib/spire-engine";

type PixelGrid = readonly string[];
type Palette = Record<string, string>;

interface MonsterSpriteDef {
  w: number;
  h: number;
  pal: Palette;
  frames: readonly PixelGrid[];
  /** Optional animated ambient pixels drawn procedurally around the monster */
  sparks?: { color: string; count: number; radius: number };
}

/**
 * Hand-crafted multi-frame Pixel-Art Monsters & Bosses matching 100bcards's crisp pixel aesthetic,
 * inspired by Slay the Spire 2's creature silhouettes (Corpse Slug, Acid Slime, Spectral Knight,
 * Flail Golem, Void Eye, Cinder Cultist, Clockwork Arbiter, and 3 towering Pixel Bosses).
 */
const PIXEL_MONSTERS: Record<string, MonsterSpriteDef> = {
  // 1. Corpse Slug (噬尸蛞蝓 - STS2 style pale-blue & gold ridged slug)
  slug: {
    w: 24,
    h: 20,
    pal: {
      k: "#1a1826",
      b: "#5b86a8",
      l: "#9ac2de",
      h: "#d7ecf7",
      g: "#e5c158",
      m: "#f4b4b4",
      e: "#ff5c7a",
    },
    frames: [
      [
        "........................",
        "........................",
        ".....kk.................",
        "....kmmk................",
        "...kmkkbkkk.............",
        "...kklbbbbkkkk..........",
        "....kllgbbblbbkk........",
        "...klllgbbllgbbbkk......",
        "..kkhllggbllggbbbbkk....",
        "..kmellggblllggbbbbbkk..",
        "...kkllggbbllggbbbbbbkk.",
        "....kllgbbbllggbbbbbbbk.",
        "...kllbbbbblllggbbbbbbk.",
        "...kbbbbbbbbllggbbbbbbk.",
        "...kbbbbbbbbbbbbbbbbbbk.",
        "....kkkkkkkkkkkkkkkkkk..",
        "........................",
        "........................",
        "........................",
        "........................",
      ],
      [
        "........................",
        "....kk..................",
        "...kmmk.................",
        "....kmkk................",
        "...kklbbkkk.............",
        "...kllbbbbkkkk..........",
        "...klllgbbblbbkk........",
        "..kkhllggbllgbbbkk......",
        "..kmellggblllggbbbkk....",
        "...kkllggbbllggbbbbbkk..",
        "....kllgbbbllggbbbbbbkk.",
        "...kllbbbbblllggbbbbbbk.",
        "...kbbbbbbbbllggbbbbbbk.",
        "...kbbbbbbbbbbbbbbbbbbk.",
        "....kkkkkkkkkkkkkkkkkk..",
        "........................",
        "........................",
        "........................",
        "........................",
        "........................",
      ],
    ],
    sparks: { color: "#93c5fd", count: 3, radius: 9 },
  },

  // 2. Acid Slime (酸液史莱姆 - STS2 emerald gel slime with bubbles)
  slime: {
    w: 24,
    h: 20,
    pal: {
      k: "#14221c",
      d: "#1d6f42",
      g: "#34b86b",
      l: "#7bf09c",
      h: "#d8ffe2",
      e: "#11181c",
      y: "#fef08a",
    },
    frames: [
      [
        "........................",
        "........................",
        "........kkkkkkkk........",
        "......kkggggggggkk......",
        ".....kggllllllggggk.....",
        "....kglhhllllllggggk....",
        "....kglhllllllgggggk....",
        "...kggllllllggggggggk...",
        "...kggleellgggleelggk...",
        "...kggleellgggleelggk...",
        "..kgggllllggggglllgggk..",
        "..kgggggllgdddgggggggk..",
        "..kggddggggdddggggddgk..",
        "..kggdddgggggggggdddgk..",
        "..kddddddddddddddddddk..",
        "...kkkkkkkkkkkkkkkkkk...",
        "........................",
        "........................",
        "........................",
        "........................",
      ],
      [
        "........................",
        "........................",
        "........................",
        ".......kkkkkkkkkk.......",
        ".....kkggggggggggkk.....",
        "....kgglllllllgggggk....",
        "...kglhhlllllllgggggk...",
        "...kggllllllggggggggk...",
        "..kgggleellgggleelgggk..",
        "..kgggleellgggleelgggk..",
        "..kgggllllggggglllgggk..",
        ".kggggggllgdddggggggggk.",
        ".kgggddggggdddggggddggk.",
        ".kgggdddgggggggggdddggk.",
        ".kddddddddddddddddddddk.",
        "..kkkkkkkkkkkkkkkkkkkk..",
        "........................",
        "........................",
        "........................",
        "........................",
      ],
    ],
    sparks: { color: "#4ade80", count: 4, radius: 10 },
  },

  // 3. Spectral Knight (幽灵骑士 - STS2 teal ghost armor & glowing greatsword)
  spectral: {
    w: 26,
    h: 26,
    pal: {
      k: "#102026",
      d: "#1b5963",
      c: "#36a6a8",
      l: "#7be8df",
      h: "#d8fffb",
      y: "#fde047",
      s: "#94e2ff",
    },
    frames: [
      [
        "..........kkkk............",
        ".........kcccck...........",
        "........kcclllck..........",
        "........kclhylck..........",
        "........kcclllck..........",
        ".......kkcccccckk.........",
        ".....kkcccllllccckk.......",
        "....kcccllccccllccck..kk..",
        "...kcccllccccccclcck.kshk.",
        "...kccclccccccccclck.kshk.",
        "...kcccddccccccddcck.kshk.",
        "....kkcddccccccddcckkshk..",
        "......kddccccccddccckshk..",
        "......kddccclccddcckksck..",
        "......kddccclccddcck.kck..",
        ".....kkddccccccddcck..k...",
        ".....kdddccccccdddck......",
        "....kddddccddccddddk......",
        "....kdd..kddddk..ddk......",
        "....k....kdd.dk....k......",
        ".........kd...k...........",
        ".........k................",
        "..........................",
        "..........................",
        "..........................",
        "..........................",
      ],
      [
        "..........................",
        "..........kkkk............",
        ".........kcccck...........",
        "........kcclllck..........",
        "........kclhylck..........",
        "........kcclllck..........",
        ".......kkcccccckk....kk...",
        ".....kkcccllllccckk.kshk..",
        "....kcccllccccllcck.kshk..",
        "...kcccllccccccclck.kshk..",
        "...kccclccccccccclckkshk..",
        "...kcccddccccccddcckkshk..",
        "....kkcddccccccddcckksck..",
        "......kddccclccddcck.kck..",
        "......kddccclccddcck..k...",
        ".....kkddccccccddcck......",
        ".....kdddccccccdddck......",
        "....kddddccddccddddk......",
        ".....kdd.kddddk.ddk.......",
        ".........kdd.dk...........",
        ".........kd...k...........",
        "..........................",
        "..........................",
        "..........................",
        "..........................",
        "..........................",
      ],
    ],
    sparks: { color: "#5eead4", count: 5, radius: 11 },
  },

  // 4. Void Eye / Mist Weaver (迷雾织影 - arcane floating pixel eye)
  eye: {
    w: 24,
    h: 22,
    pal: {
      k: "#170e24",
      p: "#5b21b6",
      v: "#9333ea",
      l: "#d8b4fe",
      w: "#f5f3ff",
      r: "#ff3366",
      y: "#fde047",
      c: "#38bdf8",
    },
    frames: [
      [
        ".........kkkkkk.........",
        ".......kkvvvvvvkk.......",
        ".....kkvvllllllvvkk.....",
        "....kvvlwwwwwwwwlvvk....",
        "...kvvlwwppvvppwwlvvk...",
        "..kvvlwwpvrrrrvpwwlvvk..",
        "..kvlwwpvrrkkrrvpwwlvk..",
        "..kvlwwpvrrkkrrvpwwlvk..",
        "..kvvlwwpvrrrrvpwwlvvk..",
        "...kvvlwwppvvppwwlvvk...",
        "....kvvlwwwwwwwwlvvk....",
        ".....kkvvllllllvvkk.....",
        ".......kkvvppvvkk.......",
        "......kv.kppppk.vk......",
        ".....kv...kppk...vk.....",
        ".....k....kppk....k.....",
        "...........kk...........",
        "........................",
        "........................",
        "........................",
        "........................",
        "........................",
      ],
      [
        "........................",
        ".........kkkkkk.........",
        ".......kkvvvvvvkk.......",
        ".....kkvvllllllvvkk.....",
        "....kvvlwwwwwwwwlvvk....",
        "...kvvlwwppvvppwwlvvk...",
        "..kvvlwwpvrryrvpwwlvvk..",
        "..kvlwwpvrrkkrrvpwwlvk..",
        "..kvlwwpvrrkkrrvpwwlvk..",
        "..kvvlwwpvrryrvpwwlvvk..",
        "...kvvlwwppvvppwwlvvk...",
        "....kvvlwwwwwwwwlvvk....",
        ".....kkvvllllllvvkk.....",
        ".......kkvvppvvkk.......",
        ".......kv.kppk.vk.......",
        "......kv..kppk..vk......",
        "...........kk...........",
        "........................",
        "........................",
        "........................",
        "........................",
        "........................",
      ],
    ],
    sparks: { color: "#c084fc", count: 5, radius: 11 },
  },

  // 5. Cinder Alchemist / Abyss Stalker (焦土炼金师 - hooded ember cultist)
  cinder: {
    w: 24,
    h: 24,
    pal: {
      k: "#1c0e10",
      d: "#4c1d24",
      r: "#b91c1c",
      o: "#f97316",
      y: "#fde047",
      w: "#fffbeb",
      g: "#78716c",
    },
    frames: [
      [
        "..........oo............",
        ".........ooyo...........",
        "........kkrrkk..........",
        ".......krrrrrrk.........",
        "......krrddddrrk........",
        ".....krrdkkkkdrk........",
        ".....krdkkyykkdrk.......",
        ".....krdkkkkkkdrk.......",
        "......krddddddrk........",
        ".....kkrrrrrrrrkk.......",
        "....krrddrrrrddrrk..oo..",
        "...krrdddrrrrdddrrkooyo.",
        "...krrdddrrrrdddrrkoyyo.",
        "...krrddrrrrrrddrrk.kk..",
        "....kkddrrrrrrddkk..kg..",
        ".....kddrrrrrrddk...kg..",
        ".....kddrrrrrrddk...kg..",
        "....kdddrrrrrrdddk..kg..",
        "....kdddrrrrrrdddk......",
        "....kkkkkk..kkkkkk......",
        "........................",
        "........................",
        "........................",
        "........................",
      ],
      [
        ".........oo.............",
        "........oywo............",
        "........kkrrkk..........",
        ".......krrrrrrk.........",
        "......krrddddrrk........",
        ".....krrdkkkkdrk........",
        ".....krdkkyykkdrk.......",
        ".....krdkkkkkkdrk.......",
        "......krddddddrk........",
        ".....kkrrrrrrrrkk..oo...",
        "....krrddrrrrddrrkoywo..",
        "...krrdddrrrrdddrrkoyo..",
        "...krrdddrrrrdddrrk.kk..",
        "...krrddrrrrrrddrrk.kg..",
        "....kkddrrrrrrddkk..kg..",
        ".....kddrrrrrrddk...kg..",
        ".....kddrrrrrrddk...kg..",
        "....kdddrrrrrrdddk......",
        "....kdddrrrrrrdddk......",
        "....kkkkkk..kkkkkk......",
        "........................",
        "........................",
        "........................",
        "........................",
      ],
    ],
    sparks: { color: "#fb923c", count: 5, radius: 10 },
  },

  // 6. Flail Golem / Armored Sentinel (链锤巨像 - STS2 twin-flail bronze knight)
  golem: {
    w: 28,
    h: 26,
    pal: {
      k: "#1a171c",
      d: "#4b4349",
      m: "#8b7a70",
      l: "#c7b299",
      h: "#f2e4cf",
      r: "#ef4444",
      y: "#f59e0b",
    },
    frames: [
      [
        "...........kkkkkk...........",
        "..........kmmmmmmk..........",
        ".........kmlhmmlmmk.........",
        ".........kmkrrkkmmk.........",
        ".........kmmmmmmmmk.........",
        "......kkkkddmmmmddkkkk......",
        "....kkmmmllllmmllllmmmkk....",
        "...kmmlhmmmmmmmmmmmmlhmmk...",
        "...kmmmmmmmmmmmmmmmmmmmmk...",
        "..kmmddmmmmmyyyymmmmddmmmk..",
        "..kmmddmmmmmyyyymmmmddmmmk..",
        ".kkmddkmmmmmmmmmmmmmkddmkk..",
        ".kmdkk.kmmmmmmmmmmmmk.kkdmk.",
        ".kk....kmmddmmmmddmmk....kk.",
        "kyk....kmmddmmmmddmmk....kyk",
        "kyyk...kmmddmmmmddmmk...kyyk",
        "kyk....kmmmkk..kkmmmk....kyk",
        ".......kmmmk....kmmmk.......",
        "......kmmmmk....kmmmmk......",
        "......kddddk....kddddk......",
        "......kkkkkk....kkkkkk......",
        "............................",
        "............................",
        "............................",
        "............................",
        "............................",
      ],
      [
        "............................",
        "...........kkkkkk...........",
        "..........kmmmmmmk..........",
        ".........kmlhmmlmmk.........",
        ".........kmkrrkkmmk.........",
        ".........kmmmmmmmmk.........",
        "......kkkkddmmmmddkkkk......",
        "....kkmmmllllmmllllmmmkk....",
        "...kmmlhmmmmmmmmmmmmlhmmk...",
        "...kmmmmmmmmmmmmmmmmmmmmk...",
        "..kmmddmmmmmyyyymmmmddmmmk..",
        "..kmmddmmmmmyyyymmmmddmmmk..",
        ".kkmddkmmmmmmmmmmmmmkddmkk..",
        ".kmdkk.kmmmmmmmmmmmmk.kkdmk.",
        "kyk....kmmddmmmmddmmk....kyk",
        "kyyk...kmmddmmmmddmmk...kyyk",
        "kyk....kmmddmmmmddmmk....kyk",
        ".......kmmmkk..kkmmmk.......",
        "......kmmmmk....kmmmmk......",
        "......kddddk....kddddk......",
        "......kkkkkk....kkkkkk......",
        "............................",
        "............................",
        "............................",
        "............................",
        "............................",
      ],
    ],
    sparks: { color: "#f59e0b", count: 4, radius: 12 },
  },

  // 7. Clockwork Arbiter (发条仲裁者 - brass mechanical sentinel)
  clockwork: {
    w: 24,
    h: 24,
    pal: {
      k: "#1b1610",
      d: "#6b4c1e",
      g: "#d97706",
      y: "#fbbf24",
      h: "#fef3c7",
      r: "#ef4444",
      w: "#ffffff",
    },
    frames: [
      [
        "..........kkkk..........",
        ".........kyyyyk.........",
        "....kk...kgyygk...kk....",
        "...kyyk.kkggggkk.kyyk...",
        "....kgykggyyyyggkygk....",
        ".....kggyyyyyyyyggk.....",
        "....kggyyddddddyyggk....",
        "...kggydrrrrrrrrdyggk...",
        "..kgyydrrrkwwkrrrdyygk..",
        "..kgyydrrrkwwkrrrdyygk..",
        "..kgyydrrrrrrrrrrdyygk..",
        "...kggydrrrrrrrrdyggk...",
        "....kggyyddddddyyggk....",
        ".....kggyyyyyyyyggk.....",
        "....kgykggyyyyggkygk....",
        "...kyyk.kkggggkk.kyyk...",
        "....kk...kgyygk...kk....",
        ".........kyyyyk.........",
        "..........kkkk..........",
        "........................",
        "........................",
        "........................",
        "........................",
        "........................",
      ],
      [
        "........kk....kk........",
        ".......kyyk..kyyk.......",
        "........kgykkgyk........",
        ".....kkkggggggggkkk.....",
        "...kyyggyyyyyyyyggyyk...",
        "...kyggyyddddddyyggyk...",
        "....kggydrrrrrrrrdygk...",
        "..kkgyydrrrkwwkrrrdygkk.",
        ".kyygyydrrrkwwkrrrdygyyk",
        "..kkgyydrrrrrrrrrrdygkk.",
        "....kggydrrrrrrrrdygk...",
        "...kyggyyddddddyyggyk...",
        "...kyyggyyyyyyyyggyyk...",
        ".....kkkggggggggkkk.....",
        "........kgykkgyk........",
        ".......kyyk..kyyk.......",
        "........kk....kk........",
        "........................",
        "........................",
        "........................",
        "........................",
        "........................",
        "........................",
        "........................",
      ],
    ],
    sparks: { color: "#fde047", count: 5, radius: 10 },
  },

  // BOSS 1: Entropy Colossus (熵增巨像 - Crowned Molten-Gold Obsidian Titan)
  boss_entropy: {
    w: 32,
    h: 32,
    pal: {
      k: "#140d14",
      d: "#2d1f2d",
      p: "#4c2f42",
      g: "#d97706",
      y: "#f5c451",
      h: "#fef3c7",
      r: "#ff2a55",
      o: "#f97316",
    },
    frames: [
      [
        ".........kk....kk....kk.........",
        "........kyyk..kyyk..kyyk........",
        "........khyk..khyk..khyk........",
        "........kyyykkkyyykkkyyk........",
        ".........kyyyyyyyyyyyyk.........",
        "........kkddddddddddddkk........",
        ".......kddppddddddddppddk.......",
        "......kddpkkrrrrrrrrkkpddk......",
        "......kddpkrrrohhhorrrkpdk......",
        "......kddpkkrrrrrrrrkkpddk......",
        ".......kddppppddddppppddk.......",
        "...kkkkkggddddddddddddggkkkkk...",
        "..kgyyyggddddppppppddddggyyygk..",
        ".kghyyggddppggyyyyggppddggyyhgk.",
        ".kgyyggddppgyyrrrrryygppddggyyk.",
        ".kggk.kddppgyyrohhoryygppddk.kgk",
        "..kk..kddppgyyrrrrryygppddk..kk.",
        "......kddppggyyyyyyyyggppddk....",
        "......kdddppggggggggggppdddk....",
        ".....kddddppppppppppppppddddk...",
        ".....kddddppddyyyyyyddppddddk...",
        ".....kddddddddggggggddddddddk...",
        "......kdddddddkkkkkkdddddddk....",
        "......kddddddk......kddddddk....",
        ".....kdddddddk......kdddddddk...",
        ".....kgggggggk......kgggggggk...",
        ".....kkkkkkkkk......kkkkkkkkk...",
        "................................",
        "................................",
        "................................",
        "................................",
        "................................",
      ],
      [
        "................................",
        ".........kk....kk....kk.........",
        "........kyyk..kyyk..kyyk........",
        "........khyk..khyk..khyk........",
        "........kyyykkkyyykkkyyk........",
        ".........kyyyyyyyyyyyyk.........",
        "........kkddddddddddddkk........",
        ".......kddppddddddddppddk.......",
        "......kddpkkrrrrrrrrkkpddk......",
        "......kddpkrrrohhhorrrkpdk......",
        "......kddpkkrrrrrrrrkkpddk......",
        ".......kddppppddddppppddk.......",
        "...kkkkkggddddddddddddggkkkkk...",
        "..kgyyyggddddppppppddddggyyygk..",
        ".kghyyggddppggyyyyggppddggyyhgk.",
        ".kgyyggddppgyyrohhoryygppddggyyk",
        ".kggk.kddppgyyrrrrryygppddk.kgk.",
        "..kk..kddppggyyyyyyyyggppddk..kk",
        "......kdddppggggggggggppdddk....",
        ".....kddddppppppppppppppddddk...",
        ".....kddddppddyyyyyyddppddddk...",
        ".....kddddddddggggggddddddddk...",
        "......kdddddddkkkkkkdddddddk....",
        "......kddddddk......kddddddk....",
        ".....kdddddddk......kdddddddk...",
        ".....kgggggggk......kgggggggk...",
        ".....kkkkkkkkk......kkkkkkkkk...",
        "................................",
        "................................",
        "................................",
        "................................",
        "................................",
      ],
    ],
    sparks: { color: "#f59e0b", count: 8, radius: 15 },
  },

  // BOSS 2: Phantom of Babel (巴别塔幽影 - Floating Arcane Monolith Lich)
  boss_babel: {
    w: 32,
    h: 32,
    pal: {
      k: "#140b24",
      d: "#2e1065",
      p: "#6d28d9",
      v: "#a855f7",
      l: "#e879f9",
      h: "#fdf4ff",
      c: "#38bdf8",
    },
    frames: [
      [
        "..............kkkk..............",
        ".............kvllvk.............",
        "............kvlhhlvk............",
        "...........kvvvllvvvk...........",
        "..........kppvvvvvvppk..........",
        ".........kppddvvvvddppk.........",
        "........kppddllhhllppddk........",
        "........kppddlhllhlppddk........",
        ".......kppddvvllllvvddppk.......",
        "...kk..kppddvvvvvvvvddppk..kk...",
        "..kvlk.kppddppccccppddppk.klvk..",
        ".kvlhk.kppddppccccppddppk.khlvk.",
        "..kvlk.kppddddppppddddppk.klvk..",
        "...kk..kppddvvvvvvvvddppk..kk...",
        ".......kppddvvllllvvddppk.......",
        "........kppddvvvvvvddppk........",
        "........kppddddvvddddppk........",
        ".........kppddvvvvddppk.........",
        ".........kppddvllvddppk.........",
        "..........kppddvvddppk..........",
        "..........kppddvvddppk..........",
        "...........kppddddppk...........",
        "...........kddkddkddk...........",
        "...........kdk.kk.kdk...........",
        "...........kk......kk...........",
        "................................",
        "................................",
        "................................",
        "................................",
        "................................",
        "................................",
        "................................",
      ],
      [
        "................................",
        "..............kkkk..............",
        ".............kvllvk.............",
        "............kvlhhlvk............",
        "...........kvvvllvvvk...........",
        "..........kppvvvvvvppk..........",
        ".........kppddvvvvddppk.........",
        "..kk....kppddllhhllppddk....kk..",
        ".kvlk...kppddlhllhlppddk...klvk.",
        "kvlhk..kppddvvllllvvddppk..khlvk",
        ".kvlk..kppddvvvvvvvvddppk..klvk.",
        "..kk...kppddppccccppddppk...kk..",
        ".......kppddppccccppddppk.......",
        ".......kppddddppppddddppk.......",
        ".......kppddvvvvvvvvddppk.......",
        ".......kppddvvllllvvddppk.......",
        "........kppddvvvvvvddppk........",
        "........kppddddvvddddppk........",
        ".........kppddvvvvddppk.........",
        ".........kppddvllvddppk.........",
        "..........kppddvvddppk..........",
        "...........kppddddppk...........",
        "...........kddkddkddk...........",
        "...........kdk.kk.kdk...........",
        "................................",
        "................................",
        "................................",
        "................................",
        "................................",
        "................................",
        "................................",
        "................................",
      ],
    ],
    sparks: { color: "#e879f9", count: 9, radius: 15 },
  },

  // BOSS 3: Chronos Devourer (时之吞噬者 - Celestial Sapphire & Gold Hourglass Wyrm)
  boss_chronos: {
    w: 32,
    h: 32,
    pal: {
      k: "#0a1624",
      d: "#164e63",
      b: "#0284c7",
      c: "#38bdf8",
      l: "#bae6fd",
      h: "#ffffff",
      g: "#f59e0b",
      y: "#fde047",
    },
    frames: [
      [
        ".....kkkkkkkkkkkkkkkkkkkkkk.....",
        "....kggggggggggggggggggggggk....",
        "....kgyyyyyyyyyyyyyyyyyyyygk....",
        ".....kkbbbbbbbbbbbbbbbbbbkk.....",
        "......kbbccccccccccccccbbk......",
        ".......kbbccyyyyyyyyccbbk.......",
        "........kbbccyyyyyyccbbk........",
        "....kk...kbbccyyyyccbbk...kk....",
        "...kclk...kbbccyyccbbk...klck...",
        "..kclhk....kbbccccbbk....khlck..",
        "..kclck.....kbbhhbbk.....kclck..",
        "...kck.......kchhck.......kck...",
        ".............kchhck.............",
        "............kbbccbbk............",
        "...........kbbccccbbk...........",
        "..........kbbccyyccbbk..........",
        ".........kbbccyyyyccbbk.........",
        "........kbbccyyyyyyccbbk........",
        ".......kbbccyyyyyyyyccbbk.......",
        "......kbbccccccccccccccbbk......",
        ".....kkbbbbbbbbbbbbbbbbbbkk.....",
        "....kgyyyyyyyyyyyyyyyyyyyygk....",
        "....kggggggggggggggggggggggk....",
        ".....kkkkkkkkkkkkkkkkkkkkkk.....",
        "................................",
        "................................",
        "................................",
        "................................",
        "................................",
        "................................",
        "................................",
        "................................",
      ],
      [
        "................................",
        ".....kkkkkkkkkkkkkkkkkkkkkk.....",
        "....kggggggggggggggggggggggk....",
        "....kgyyyyyyyyyyyyyyyyyyyygk....",
        ".....kkbbbbbbbbbbbbbbbbbbkk.....",
        "......kbbccccccccccccccbbk......",
        "...kk..kbbccyyyyyyyyccbbk..kk...",
        "..kclk..kbbccyyyyyyccbbk..klck..",
        ".kclhk...kbbccyyyyccbbk...khlck.",
        ".kclck....kbbccyyccbbk....kclck.",
        "..kck......kbbccccbbk......kck..",
        "............kbbhhbbk............",
        ".............kchhck.............",
        "............kbbccbbk............",
        "...........kbbccccbbk...........",
        "..........kbbccyyccbbk..........",
        ".........kbbccyyyyccbbk.........",
        "........kbbccyyyyyyccbbk........",
        ".......kbbccyyyyyyyyccbbk.......",
        "......kbbccccccccccccccbbk......",
        ".....kkbbbbbbbbbbbbbbbbbbkk.....",
        "....kgyyyyyyyyyyyyyyyyyyyygk....",
        "....kggggggggggggggggggggggk....",
        ".....kkkkkkkkkkkkkkkkkkkkkk.....",
        "................................",
        "................................",
        "................................",
        "................................",
        "................................",
        "................................",
        "................................",
        "................................",
      ],
    ],
    sparks: { color: "#38bdf8", count: 9, radius: 15 },
  },
};

function resolveMonsterSprite(enemy: SpireEnemy): MonsterSpriteDef {
  const n = enemy.name_en.toLowerCase();
  if (n.includes("entropy colossus")) return PIXEL_MONSTERS.boss_entropy;
  if (n.includes("babel")) return PIXEL_MONSTERS.boss_babel;
  if (n.includes("chronos")) return PIXEL_MONSTERS.boss_chronos;
  if (n.includes("slug") || n.includes("leech")) return PIXEL_MONSTERS.slug;
  if (n.includes("slime") || n.includes("ooze")) return PIXEL_MONSTERS.slime;
  if (n.includes("spectral") || n.includes("phantom") || n.includes("wraith")) return PIXEL_MONSTERS.spectral;
  if (n.includes("mist") || n.includes("observer") || n.includes("void")) return PIXEL_MONSTERS.eye;
  if (n.includes("cinder") || n.includes("stalker") || n.includes("cultist")) return PIXEL_MONSTERS.cinder;
  if (n.includes("clockwork")) return PIXEL_MONSTERS.clockwork;
  return PIXEL_MONSTERS.golem;
}

/**
 * Crisp animated Pixel-Art Monster & Boss Canvas matching our 100bcards pixel heroes.
 * Supports multi-frame idle animation, orbiting pixel sparks, and white/crimson hit flash!
 */
export function SpireMonsterSvg({ enemy, isHit = false }: { enemy: SpireEnemy; isHit?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const def = resolveMonsterSprite(enemy);
  const isBoss = enemy.tier === "boss";

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = def.w;
    canvas.height = def.h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let frameIdx = 0;
    let tick = 0;

    const paint = () => {
      ctx.clearRect(0, 0, def.w, def.h);
      const grid = def.frames[frameIdx % def.frames.length];
      for (let y = 0; y < grid.length; y++) {
        const row = grid[y];
        for (let x = 0; x < row.length; x++) {
          const ch = row[x];
          if (ch === ".") continue;
          const col = isHit ? "#ffffff" : def.pal[ch];
          if (!col) continue;
          ctx.fillStyle = col;
          ctx.fillRect(x, y, 1, 1);
        }
      }

      // Orbiting pixel sparks around creature
      if (def.sparks && !isHit) {
        ctx.fillStyle = def.sparks.color;
        for (let i = 0; i < def.sparks.count; i++) {
          const angle = tick * 0.25 + (i * Math.PI * 2) / def.sparks.count;
          const px = Math.round(def.w / 2 + Math.cos(angle) * def.sparks.radius);
          const py = Math.round(def.h / 2 + Math.sin(angle) * (def.sparks.radius * 0.65));
          if (px >= 0 && px < def.w && py >= 0 && py < def.h) {
            ctx.fillRect(px, py, 1, 1);
          }
        }
      }
      tick += 1;
      if (tick % 3 === 0) frameIdx += 1;
    };

    paint();
    const timer = window.setInterval(paint, 140);
    return () => window.clearInterval(timer);
  }, [def, isHit]);

  return (
    <canvas
      ref={canvasRef}
      width={def.w}
      height={def.h}
      className={`spire-pixel-monster-canvas ${isBoss ? "is-boss" : ""}`}
      aria-hidden="true"
    />
  );
}

/**
 * Ornate Slay-the-Spire style Card Art Emblem inside every hand card.
 */
export function SpireCardArtSvg({ card }: { card: SpireDeckCard }) {
  const eff = card.effects || {};
  if (card.kind === "status") {
    if (card.specialRule === "status_burn") {
      return (
        <svg viewBox="0 0 80 42" className="spire-card-art-svg" aria-hidden="true">
          <circle cx="40" cy="22" r="15" fill="rgba(239,68,68,0.18)" stroke="#f97316" strokeWidth="1.8" />
          <path d="M40 5 Q54 17 49 32 Q40 39 31 32 Q26 17 40 5 Z" fill="#ef4444" />
          <path d="M40 13 Q46 21 44 29 Q40 33 36 29 Q34 21 40 13 Z" fill="#fde047" />
        </svg>
      );
    }
    if (card.specialRule === "status_slimed") {
      return (
        <svg viewBox="0 0 80 42" className="spire-card-art-svg" aria-hidden="true">
          <path d="M24 28 Q26 12 40 9 Q54 12 56 28 Q50 36 40 34 Q30 36 24 28 Z" fill="#22c55e" opacity="0.88" />
          <circle cx="34" cy="21" r="2.6" fill="#052e16" />
          <circle cx="46" cy="21" r="2.6" fill="#052e16" />
          <circle cx="49" cy="14" r="2" fill="#bbf7d0" />
        </svg>
      );
    }
    if (card.specialRule === "status_void") {
      return (
        <svg viewBox="0 0 80 42" className="spire-card-art-svg" aria-hidden="true">
          <circle cx="40" cy="21" r="15" fill="#090612" stroke="#a855f7" strokeWidth="2.2" strokeDasharray="5 3" />
          <circle cx="40" cy="21" r="8" fill="#3b0764" stroke="#e879f9" strokeWidth="1.5" />
          <circle cx="40" cy="21" r="3" fill="#000000" />
        </svg>
      );
    }
    return (
      <svg viewBox="0 0 80 42" className="spire-card-art-svg" aria-hidden="true">
        <path d="M40 21 m-13 0 a13 13 0 1 0 26 0 a10 10 0 1 0 -20 0 a6 6 0 1 0 12 0" fill="none" stroke="#94a3b8" strokeWidth="2.2" strokeLinecap="round" />
      </svg>
    );
  }
  if (card.kind === "curse") {
    return (
      <svg viewBox="0 0 80 42" className="spire-card-art-svg" aria-hidden="true">
        <circle cx="40" cy="21" r="14" fill="rgba(24,24,27,0.8)" stroke="#71717a" strokeWidth="2" strokeDasharray="4 3" />
        <path d="M32 13 L48 29 M48 13 L32 29" stroke="#ef4444" strokeWidth="2.6" strokeLinecap="round" />
      </svg>
    );
  }
  if (eff.doom) {
    return (
      <svg viewBox="0 0 80 42" className="spire-card-art-svg" aria-hidden="true">
        <circle cx="40" cy="21" r="15" fill="rgba(16,185,129,0.16)" stroke="#34d399" strokeWidth="2" />
        <path d="M40 21 L32 9 A14 14 0 0 1 48 9 Z M40 21 L53 26 A14 14 0 0 1 44 34 Z M40 21 L36 34 A14 14 0 0 1 27 26 Z" fill="#34d399" />
        <circle cx="40" cy="21" r="3.4" fill="#ecfdf5" />
      </svg>
    );
  }
  if (eff.summon || card.specialRule?.startsWith("summon_")) {
    return (
      <svg viewBox="0 0 80 42" className="spire-card-art-svg" aria-hidden="true">
        <circle cx="40" cy="21" r="13" fill="rgba(232,121,249,0.16)" stroke="#e879f9" strokeWidth="2.4" strokeDasharray="5 3" />
        <polygon points="40,10 49,21 40,32 31,21" fill="#c084fc" stroke="#fdf4ff" strokeWidth="1.4" />
        <circle cx="40" cy="21" r="3.5" fill="#fef08a" />
      </svg>
    );
  }
  if (card.specialRule === "soul_draw" || card.specialRule === "add_souls") {
    return (
      <svg viewBox="0 0 80 42" className="spire-card-art-svg" aria-hidden="true">
        <circle cx="40" cy="21" r="14" fill="rgba(56,189,248,0.18)" stroke="#7dd3fc" strokeWidth="1.8" />
        <polygon points="40,5 44,17 57,21 44,25 40,37 36,25 23,21 36,17" fill="#38bdf8" />
        <circle cx="40" cy="21" r="4.5" fill="#ffffff" />
      </svg>
    );
  }
  if (eff.burn) {
    return (
      <svg viewBox="0 0 80 42" className="spire-card-art-svg" aria-hidden="true">
        <path d="M40 4 Q55 17 50 32 Q40 40 30 32 Q25 17 40 4 Z" fill="#f97316" opacity="0.92" />
        <path d="M40 12 Q47 21 44 30 Q40 34 36 30 Q33 21 40 12 Z" fill="#fde047" />
      </svg>
    );
  }
  if (eff.aoe_damage || card.kind === "burst") {
    return (
      <svg viewBox="0 0 80 42" className="spire-card-art-svg" aria-hidden="true">
        <circle cx="40" cy="21" r="15" fill="none" stroke="rgba(245,196,81,0.4)" strokeWidth="1.4" />
        <polygon points="40,3 46,15 60,21 46,27 40,39 34,27 20,21 34,15" fill="#f5c451" />
        <circle cx="40" cy="21" r="5.5" fill="#fffbeb" />
      </svg>
    );
  }
  if (eff.block && !eff.damage) {
    return (
      <svg viewBox="0 0 80 42" className="spire-card-art-svg" aria-hidden="true">
        <path d="M25 8 L40 3 L55 8 L53 25 L40 38 L27 25 Z" fill="#1e3a5f" stroke="#38bdf8" strokeWidth="2.4" />
        <path d="M40 10 L40 31 M31 19 L49 19" stroke="#bae6fd" strokeWidth="2.2" />
      </svg>
    );
  }
  if (eff.heal) {
    return (
      <svg viewBox="0 0 80 42" className="spire-card-art-svg" aria-hidden="true">
        <rect x="36" y="6" width="8" height="30" rx="2" fill="#4ade80" />
        <rect x="25" y="17" width="30" height="8" rx="2" fill="#4ade80" />
      </svg>
    );
  }
  if (card.kind === "buff" || card.kind === "control") {
    return (
      <svg viewBox="0 0 80 42" className="spire-card-art-svg" aria-hidden="true">
        <circle cx="40" cy="21" r="14" fill="none" stroke="#c084fc" strokeWidth="2.2" />
        <polygon points="40,9 50,27 30,27" fill="#e879f9" opacity="0.88" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 80 42" className="spire-card-art-svg" aria-hidden="true">
      <path d="M18 33 Q40 4 62 11" fill="none" stroke="#fb7185" strokeWidth="4.2" strokeLinecap="round" />
      <path d="M21 31 Q41 10 59 14" fill="none" stroke="#fff1f2" strokeWidth="1.7" strokeLinecap="round" />
      <polygon points="58,11 66,8 61,18" fill="#fde68a" />
    </svg>
  );
}

/**
 * Custom Sculpted Slay-the-Spire 2 Cartography Medallion Icons for the 12-Row Spire Map!
 */
export function SpireMapMedallionSvg({ type }: { type: MapNodeType }) {
  switch (type) {
    case "boss":
      return (
        <svg viewBox="0 0 36 36" className="spire-medallion-svg" aria-hidden="true">
          <path d="M6 25 L9 12 L14 17 L18 8 L22 17 L27 12 L30 25 Z" fill="#f5c451" stroke="#fffbeb" strokeWidth="1.5" strokeLinejoin="round" />
          <rect x="7" y="26" width="22" height="3.5" rx="1.5" fill="#fde68a" />
          <circle cx="18" cy="19" r="2.2" fill="#dc2626" />
        </svg>
      );
    case "elite":
      return (
        <svg viewBox="0 0 32 32" className="spire-medallion-svg" aria-hidden="true">
          <path d="M8 13 Q4 6 10 8 L12 11 Q16 9 20 11 L22 8 Q28 6 24 13 Q25 21 20 25 L12 25 Q7 21 8 13 Z" fill="#c084fc" stroke="#fae8ff" strokeWidth="1.3" />
          <circle cx="13" cy="17" r="2" fill="#1e1b4b" />
          <circle cx="19" cy="17" r="2" fill="#1e1b4b" />
          <path d="M13 22 L19 22" stroke="#1e1b4b" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
    case "campfire":
      return (
        <svg viewBox="0 0 32 32" className="spire-medallion-svg" aria-hidden="true">
          <path d="M16 5 Q24 13 21 21 Q16 25 11 21 Q8 13 16 5 Z" fill="#f97316" />
          <path d="M16 11 Q20 16 18.5 21 Q16 23 13.5 21 Q12 16 16 11 Z" fill="#fde047" />
          <path d="M8 25 L24 22 M8 22 L24 25" stroke="#a16207" strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      );
    case "shop":
      return (
        <svg viewBox="0 0 32 32" className="spire-medallion-svg" aria-hidden="true">
          <path d="M11 11 L21 11 L24 24 Q24 27 16 27 Q8 27 8 24 Z" fill="#eab308" stroke="#fef9c3" strokeWidth="1.3" />
          <path d="M13 11 Q16 6 19 11" fill="none" stroke="#fde047" strokeWidth="2" strokeLinecap="round" />
          <text x="16" y="22" textAnchor="middle" fontSize="10" fontWeight="900" fill="#422006">$</text>
        </svg>
      );
    case "treasure":
      return (
        <svg viewBox="0 0 32 32" className="spire-medallion-svg" aria-hidden="true">
          <rect x="6" y="13" width="20" height="13" rx="2.5" fill="#0284c7" stroke="#bae6fd" strokeWidth="1.4" />
          <path d="M6 15 L26 15 M16 11 L16 26" stroke="#fde047" strokeWidth="2.2" />
          <rect x="13.5" y="15.5" width="5" height="5" rx="1" fill="#fef08a" />
        </svg>
      );
    case "event":
      return (
        <svg viewBox="0 0 32 32" className="spire-medallion-svg" aria-hidden="true">
          <polygon points="16,4 27,16 16,28 5,16" fill="rgba(139,92,246,0.28)" stroke="#a78bfa" strokeWidth="1.6" />
          <text x="16" y="21" textAnchor="middle" fontSize="14" fontWeight="900" fill="#ede9fe">?</text>
        </svg>
      );
    case "combat":
    default:
      return (
        <svg viewBox="0 0 32 32" className="spire-medallion-svg" aria-hidden="true">
          <path d="M8 24 L23 9 M21 7 L25 11" stroke="#f87171" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M24 24 L9 9 M11 7 L7 11" stroke="#cbd5e1" strokeWidth="2.4" strokeLinecap="round" />
          <circle cx="16" cy="16" r="2.4" fill="#fde047" />
        </svg>
      );
  }
}
