/**
 * 路线 B 工具声明，供定义自描述与实例共用。
 */
import type { ToolSpec } from 'cortico/core/types.ts'

export const HOUSE_GO_SPEC: ToolSpec = {
  name: 'house_go',
  tags: ['act'],
  description:
    'Look around your current scene with no arguments. Peek at another scene without moving, switch scene or spot, change outfit, describe an activity, gesture, or show a transient in-scene 3D bubble.',
  parameters: {
    type: 'object',
    additionalProperties: false,
    properties: {
      scene: {
        type: 'string',
        description: 'Optional scene ID or name. A different scene uses its default spot when to is omitted.',
      },
      peek: {
        type: 'boolean',
        description: 'Optional. When true with scene, inspect that scene summary, rooms, and spots without moving.',
      },
      to: {
        type: 'string',
        description: 'Optional spot ID, room, label, or alias in the target scene.',
      },
      activity: {
        type: 'string',
        maxLength: 40,
        description: 'Optional short phrase of what you are doing there (e.g. 坐着听会儿雨).',
      },
      outfit: {
        type: 'string',
        description:
          'Optional outfit ID or name, with an optional :scheme suffix.',
      },
      say: {
        type: 'string',
        maxLength: 140,
        description: 'Optional 1–2 sentence transient ambient bubble shown ONLY inside the 3D scene (does NOT enter chat history, the 3D chat box, or the desktop pet; supports 【motion】 and <expression> markers).',
      },
      act: {
        type: 'string',
        maxLength: 24,
        description: 'Optional expression or motion word (e.g. 开心, 眨眼, 害羞, 挥手, 伸懒腰/跳跃, 困).',
      },
    },
  },
}

export const HOUSE_LOOK_SPEC: ToolSpec = {
  name: 'house_look',
  tags: ['read', 'snapshot'],
  description: 'See your actual 3D surroundings directly: captures a live image of your current location and returns the image to you (with your location in words), without moving. Defaults to the building and nearby streets; pass zoom for map scale or view="scene" to look inside your current scene.',
  parameters: {
    type: 'object',
    additionalProperties: false,
    properties: {
      view: { type: 'string', enum: ['map', 'scene'], description: 'World map (default) or inside the current scene.' },
      zoom: { type: 'string', enum: ['near', 'district', 'overview'], description: 'Map scale: nearby streets (default), district, or the whole world.' },
    },
  },
}
