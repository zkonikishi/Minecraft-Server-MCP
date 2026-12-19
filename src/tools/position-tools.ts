import { z } from "zod";
import mineflayer from '#game-runtime';
import pathfinderPkg from 'mineflayer-pathfinder';
const { goals } = pathfinderPkg;
import { Vec3 } from 'runtime-vec3';
import { ToolFactory } from '../tool-factory.js';
import { structuredResponse } from '../structured-response.js';
import { registerNavigationTools, stopRoute } from './navigation-tools.js';
import { coordinateFields, runtimePosition } from './coordinate-utils.js';

type Direction = 'forward' | 'back' | 'left' | 'right';

export function registerPositionTools(factory: ToolFactory, getBot: () => mineflayer.Bot): void {
  registerNavigationTools(factory, getBot);
  factory.registerTool(
    "get-position",
    "Get the current position of the bot",
    {},
    async () => {
      const bot = getBot();
      const position = bot.entity.position;
      const pos = {
        x: Math.floor(position.x),
        y: Math.floor(position.y),
        z: Math.floor(position.z)
      };
      return structuredResponse(factory, `Current position: (${pos.x}, ${pos.y}, ${pos.z})`, pos);
    }
  );

  factory.registerTool(
    "measure-position",
    "Measure from the bot's feet to a point without moving. Returns XYZ delta, straight and horizontal distances in blocks, and signed horizontal turn in degrees (+right, -left; null if undefined). Not a path or visibility check.",
    coordinateFields,
    async ({ x, y, z }) => {
      const { position, yaw } = getBot().entity;
      const delta = new Vec3(x, y, z).minus(runtimePosition(position));
      const { x: dx, y: dy, z: dz } = delta;
      const horizontalDistance = Math.hypot(dx, dz);
      const distance = Math.hypot(dx, dy, dz);
      if (!Number.isFinite(distance)) throw new Error('Cannot measure a non-finite position');

      let turnDegrees: number | null = null;
      if (horizontalDistance > 0 && Number.isFinite(yaw)) {
        // Mineflayer yaw 0 faces -Z and increases towards -X.
        const forward = new Vec3(-Math.sin(yaw), 0, -Math.cos(yaw));
        const target = new Vec3(dx / horizontalDistance, 0, dz / horizontalDistance);
        const side = forward.x * target.z - forward.z * target.x;
        const angle = forward.angleTo(target);
        // acos can lose precision or round outside [-1, 1] near parallel vectors.
        const degrees = (Math.abs(side) < 1e-7 || !Number.isFinite(angle)
          ? Math.atan2(side, forward.dot(target))
          : Math.sign(side) * angle) * 180 / Math.PI;
        turnDegrees = Math.abs(degrees) === 180 ? 180 : degrees || 0;
      }
      const measurement = { delta: { x: dx, y: dy, z: dz }, distance, horizontalDistance, turnDegrees };
      return { ...factory.createResponse(JSON.stringify(measurement)), structuredContent: measurement };
    }
  );

  factory.registerTool(
    "move-to-position",
    "Move the bot to a specific position",
    {
      ...coordinateFields,
      range: z.coerce.number().finite().optional().describe("How close to get to the target (default: 1)"),
      timeoutMs: z.number().int().min(50).optional().describe("Timeout in milliseconds before cancelling (min: 50, default: no timeout)")
    },
    async ({ x, y, z, range = 1, timeoutMs }: { x: number; y: number; z: number; range?: number; timeoutMs?: number }) => {
      const bot = getBot();
      const goal = new goals.GoalNear(x, y, z, range);
      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      let timeoutPromise: Promise<never> | null = null;
      let timedOut = false;

      if (timeoutMs !== undefined) {
        timeoutPromise = new Promise((_, reject) => {
          timeoutId = setTimeout(() => {
            timedOut = true;
            reject(new Error(`Move timed out after ${timeoutMs}ms`));
          }, timeoutMs);
        });
      }

      const gotoPromise = bot.pathfinder.goto(goal);

      try {
        if (timeoutPromise) {
          await Promise.race([gotoPromise, timeoutPromise]);
        } else {
          await gotoPromise;
        }
        return factory.createResponse(`Successfully moved to position near (${x}, ${y}, ${z})`);
      } catch (error) {
        if (timedOut) {
          throw new Error(`Move timed out after ${timeoutMs}ms`, { cause: error });
        }
        throw new Error('Failed to execute move-to-position', { cause: error });
      } finally {
        if (timeoutId) {
          clearTimeout(timeoutId);
        }
        if (timedOut) {
          bot.pathfinder.stop();
          gotoPromise.catch(() => {});
        }
      }
    }
  );

  factory.registerTool("stop-pathfinding", "Clear the active navigation or follow goal; does not cancel creative flight or other tools", {}, async () => {
    const bot = getBot();
    if (stopRoute(bot)) return factory.createResponse('Pathfinding goal cleared');
    const pathfinder = bot.pathfinder;
    if (!pathfinder.goal) return factory.createResponse("No active pathfinding goal");
    pathfinder.setGoal(null);
    return factory.createResponse("Pathfinding goal cleared");
  });

  factory.registerTool(
    "look-at",
    "Make the bot look at a specific position",
    coordinateFields,
    async ({ x, y, z }) => {
      const bot = getBot();
      await bot.lookAt(new Vec3(x, y, z), true);
      return factory.createResponse(`Looking at position (${x}, ${y}, ${z})`);
    }
  );

  factory.registerTool(
    "jump",
    "Make the bot jump",
    {},
    async () => {
      const bot = getBot();
      bot.setControlState('jump', true);
      // Keep the exclusive action permit until the jump control state is
      // released; returning early would let another action overlap the jump.
      await new Promise<void>((resolve) => {
        setTimeout(() => {
          bot.setControlState('jump', false);
          resolve();
        }, 250);
      });
      return factory.createResponse("Successfully jumped");
    }
  );

  factory.registerTool(
    "move-in-direction",
    "Move the bot in a specific direction for a duration",
    {
      direction: z.enum(['forward', 'back', 'left', 'right']).describe("Direction to move"),
      duration: z.number().optional().describe("Duration in milliseconds (default: 1000)")
    },
    async ({ direction, duration = 1000 }: { direction: Direction, duration?: number }) => {
      const bot = getBot();
      return new Promise((resolve) => {
        bot.setControlState(direction, true);
        setTimeout(() => {
          bot.setControlState(direction, false);
          resolve(factory.createResponse(`Moved ${direction} for ${duration}ms`));
        }, duration);
      });
    }
  );
}
