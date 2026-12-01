import { connectedToolFixture } from './helpers/connected-tool-fixture.js';
import test from 'ava';
import { registerGameStateTools } from '../src/tools/gamestate-tools.js';
import type mineflayer from '#game-runtime';

test('registerGameStateTools registers detect-gamemode tool', (t) => {
  const { mockServer, factory } = connectedToolFixture();
  const mockBot = {} as Partial<mineflayer.Bot>;
  const getBot = () => mockBot as mineflayer.Bot;

  registerGameStateTools(factory, getBot);

  const toolCalls = mockServer.tool.getCalls();
  const detectGamemodeCall = toolCalls.find(call => call.args[0] === 'detect-gamemode');

  t.truthy(detectGamemodeCall);
  t.is(detectGamemodeCall!.args[1], 'Detect the gamemode on game');
});

test('detect-gamemode returns creative mode', async (t) => {
  const { mockServer, factory } = connectedToolFixture();
  
  const mockBot = {
    game: {
      gameMode: 'creative'
    }
  } as Partial<mineflayer.Bot>;
  const getBot = () => mockBot as mineflayer.Bot;

  registerGameStateTools(factory, getBot);

  const toolCalls = mockServer.tool.getCalls();
  const detectGamemodeCall = toolCalls.find(call => call.args[0] === 'detect-gamemode');
  const executor = detectGamemodeCall!.args[3];

  const result = await executor({});

  t.true(result.content[0].text.includes('creative'));
});

test('detect-gamemode returns survival mode', async (t) => {
  const { mockServer, factory } = connectedToolFixture();
  
  const mockBot = {
    game: {
      gameMode: 'survival'
    }
  } as Partial<mineflayer.Bot>;
  const getBot = () => mockBot as mineflayer.Bot;

  registerGameStateTools(factory, getBot);

  const toolCalls = mockServer.tool.getCalls();
  const detectGamemodeCall = toolCalls.find(call => call.args[0] === 'detect-gamemode');
  const executor = detectGamemodeCall!.args[3];

  const result = await executor({});

  t.true(result.content[0].text.includes('survival'));
});

test('detect-gamemode returns adventure mode', async (t) => {
  const { mockServer, factory } = connectedToolFixture();
  
  const mockBot = {
    game: {
      gameMode: 'adventure'
    }
  } as Partial<mineflayer.Bot>;
  const getBot = () => mockBot as mineflayer.Bot;

  registerGameStateTools(factory, getBot);

  const toolCalls = mockServer.tool.getCalls();
  const detectGamemodeCall = toolCalls.find(call => call.args[0] === 'detect-gamemode');
  const executor = detectGamemodeCall!.args[3];

  const result = await executor({});

  t.true(result.content[0].text.includes('adventure'));
});
