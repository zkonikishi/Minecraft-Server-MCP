import { z } from 'zod';
import { Vec3 } from 'runtime-vec3';
import type { Bot } from '#game-runtime';

export const coordinateFields = {
  x: z.coerce.number().describe("X coordinate"),
  y: z.coerce.number().describe("Y coordinate"),
  z: z.coerce.number().describe("Z coordinate")
};

// Entity providers may still return vec3 0.1. Copy only the coordinates across the runtime boundary.
export function runtimePosition({ x, y, z }: Pick<Vec3, 'x' | 'y' | 'z'>): Vec3 {
  return new Vec3(x, y, z);
}

export function clickDirectionFromBot(bot: Bot, blockPosition: Vec3): Vec3 {
  const botPosition = bot.entity.position;
  const dx = botPosition.x - (blockPosition.x + 0.5);
  const dy = (botPosition.y + bot.entity.height * 0.75) - (blockPosition.y + 0.5);
  const dz = botPosition.z - (blockPosition.z + 0.5);

  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  const az = Math.abs(dz);

  if (ay >= ax && ay >= az) return new Vec3(0, Math.sign(dy) || 1, 0);
  if (ax >= az) return new Vec3(Math.sign(dx) || 1, 0, 0);
  return new Vec3(0, 0, Math.sign(dz) || 1);
}
