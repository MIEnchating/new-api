/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { projectHeader, sceneFilename, type AnimationProgram } from '../types'

export function animationProject(program: AnimationProgram): {
  worker: string | string[]
  sources: { path: string; code: string; title?: string }[]
} {
  if (!program.files) {
    return {
      worker: program.code,
      sources: [
        {
          path: 'animation.js',
          code: projectHeader(program.spec, program.code),
        },
      ],
    }
  }

  const { files, spec } = program
  const modules = [
    {
      path: 'shared.js',
      entry: 'createShared',
      binding: 'createShared',
      code: files.shared,
    },
    ...files.scenes.map((code, index) => ({
      path: sceneFilename(index),
      entry: 'renderScene',
      binding: `scene${index + 1}`,
      code,
      title: spec.scenes[index].title,
    })),
  ]
  if (files.audio) {
    modules.push({
      path: 'audio.js',
      entry: 'composeAudio',
      binding: 'score',
      code: files.audio,
    })
  }
  const starts = spec.scenes.map((scene) => scene.start)
  const scenes = files.scenes.map((_, index) => `scene${index + 1}`)
  const main = `const shared = createShared()
const scenes = [${scenes.join(', ')}]
const starts = ${JSON.stringify(starts)}

function renderFrame(ctx, time, width, height) {
  let index = starts.length - 1
  while (index > 0 && time < starts[index]) index--
  const start = starts[index]
  const end = starts[index + 1] ?? ${spec.durationSeconds}
  scenes[index](ctx, time, width, height, shared, time - start, end - start)
}
${
  files.audio
    ? `
function composeAudio(note, duration) {
  score(note, duration, shared)
}
`
    : ''
}`
  // The opaque iframe cannot resolve filesystem imports. Link the same
  // entry points as private scopes only when building its offline Worker.
  const worker = modules.flatMap(({ entry, binding, code }) => [
    `const ${binding} = (() => {`,
    code,
    `return ${entry}; })();`,
  ])
  worker.push(main)

  const imports = modules.map(({ entry, binding, path }) => {
    const name = entry === binding ? entry : `${entry} as ${binding}`
    return `import { ${name} } from './${path}'`
  })
  const exports = files.audio ? 'renderFrame, composeAudio' : 'renderFrame'
  const sources = [
    {
      path: 'main.js',
      code: `${imports.join('\n')}\n\n${main}\nexport { ${exports} }\n`,
    },
    { path: 'project.json', code: JSON.stringify(spec, null, 2) },
    ...modules.map((module) => ({
      ...module,
      code: `${module.code}\n\nexport { ${module.entry} }\n`,
    })),
  ]
  return { worker, sources }
}
