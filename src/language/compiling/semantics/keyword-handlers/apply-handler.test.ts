import either from '@matt.kantor/either'
import assert from 'node:assert'
import {
  compileToInlinePlz,
  compileWithoutSpans,
  parseAndCompileAndRun,
  testCases,
  toSyntaxTree,
  valueAtKeyPath,
} from '../../../../test-utilities.test.js'
import { parse } from '../../../parsing/parser.js'
import { elaborationSuite, success } from '../test-utilities.test.js'

elaborationSuite('@apply', [
  [
    { 0: '@apply', 1: { 0: { 0: '@lookup', 1: { key: 'identity' } }, 1: 'a' } },
    success('a'),
  ],
  [
    {
      0: '@apply',
      1: {
        function: { 0: '@lookup', 1: { key: 'identity' } },
        argument: 'a',
      },
    },
    success('a'),
  ],
  [
    {
      0: '@apply',
      1: {
        function: { 0: '@lookup', 1: { key: 'identity' } },
        argument: { foo: 'bar' },
      },
    },
    success({ foo: 'bar' }),
  ],
  [
    { 0: '@apply', 1: { function: 'not a function', argument: 'a' } },
    output => {
      assert(either.isLeft(output))
    },
  ],
  [
    {
      0: '@apply',
      1: {
        function: {
          0: '@function',
          1: { 0: 'x', 1: { 0: '@lookup', 1: { 0: 'x' } } },
        },
        argument: 'identity is identical',
      },
    },
    success('identity is identical'),
  ],
  [
    {
      0: '@apply',
      1: {
        function: {
          0: '@function',
          1: {
            parameter: 'a',
            body: {
              0: '@apply',
              1: {
                function: {
                  0: '@function',
                  1: {
                    parameter: 'b',
                    body: {
                      A: { 0: '@lookup', 1: { key: 'a' } },
                      B: { 0: '@lookup', 1: { key: 'b' } },
                    },
                  },
                },
                argument: 'b',
              },
            },
          },
        },
        argument: 'a',
      },
    },
    success({ A: 'a', B: 'b' }),
  ],
  [
    {
      0: '@apply',
      1: {
        function: {
          0: '@function',
          1: {
            0: {
              x: {
                0: '@index',
                1: {
                  0: { 0: '@lookup', 1: { 0: 'boolean' } },
                  1: { 0: 'type' },
                },
              },
            },
            1: {
              0: '@apply',
              1: {
                function: {
                  0: '@index',
                  1: {
                    0: { 0: '@lookup', 1: { 0: 'boolean' } },
                    1: { 0: 'not' },
                  },
                },
                argument: { 0: '@lookup', 1: { 0: 'x' } },
              },
            },
          },
        },
        argument: 'false',
      },
    },
    success('true'),
  ],
  [
    {
      0: '@apply',
      1: {
        function: {
          0: '@function',
          1: {
            0: { x: { a: 'it works' } },
            1: {
              0: '@index',
              1: {
                0: { 0: '@lookup', 1: { 0: 'x' } },
                1: { 0: 'a' },
              },
            },
          },
        },
        argument: { a: 'it works' },
      },
    },
    success('it works'),
  ],
  [
    // {
    //   a: "a"
    //   b: (a => {
    //     a: "b"
    //     b: (a => :a)("it works")
    //   })("unused")
    // }
    {
      a: 'a',
      b: {
        0: '@apply',
        1: {
          function: {
            0: '@function',
            1: {
              parameter: 'a',
              body: {
                a: 'b',
                b: {
                  0: '@apply',
                  1: {
                    function: {
                      0: '@function',
                      1: {
                        parameter: 'a',
                        body: {
                          0: '@lookup',
                          1: { key: 'a' },
                        },
                      },
                    },
                    argument: 'it works',
                  },
                },
              },
            },
          },
          argument: 'unused',
        },
      },
    },
    success({
      a: 'a',
      b: {
        a: 'b',
        b: 'it works',
      },
    }),
  ],
  [
    // {
    //   a: "a"
    //   b: (a => {
    //     a: "it works"
    //     b: (a => :a)(:a)
    //   })("unused")
    // }
    {
      a: 'a',
      b: {
        0: '@apply',
        1: {
          function: {
            0: '@function',
            1: {
              parameter: 'a',
              body: {
                a: 'it works',
                b: {
                  0: '@apply',
                  1: {
                    function: {
                      0: '@function',
                      1: {
                        parameter: 'a',
                        body: { 0: '@lookup', 1: { key: 'a' } },
                      },
                    },
                    argument: { 0: '@lookup', 1: { key: 'a' } },
                  },
                },
              },
            },
          },
          argument: 'unused',
        },
      },
    },
    success({
      a: 'a',
      b: {
        a: 'it works',
        b: 'it works',
      },
    }),
  ],
  [
    // {
    //   a:"it works"
    //   b: (a => {
    //     b: (a => :a)(:a)
    //   })(:a)
    // }
    {
      a: 'it works',
      b: {
        0: '@apply',
        1: {
          function: {
            0: '@function',
            1: {
              parameter: 'a',
              body: {
                b: {
                  0: '@apply',
                  1: {
                    function: {
                      0: '@function',
                      1: {
                        parameter: 'a',
                        body: { 0: '@lookup', 1: { key: 'a' } },
                      },
                    },
                    argument: { 0: '@lookup', 1: { key: 'a' } },
                  },
                },
              },
            },
          },
          argument: { 0: '@lookup', 1: { key: 'a' } },
        },
      },
    },
    success({
      a: 'it works',
      b: {
        b: 'it works',
      },
    }),
  ],
  [
    // {
    //   a: "a"
    //   b: (a => {
    //     a: "it works"
    //     b: (b => :a)("unused")
    //   })("unused")
    // }
    {
      a: 'a',
      b: {
        0: '@apply',
        1: {
          function: {
            0: '@function',
            1: {
              parameter: 'a',
              body: {
                a: 'it works',
                b: {
                  0: '@apply',
                  1: {
                    function: {
                      0: '@function',
                      1: {
                        parameter: 'b',
                        body: { 0: '@lookup', 1: { key: 'a' } },
                      },
                    },
                    argument: 'unused',
                  },
                },
              },
            },
          },
          argument: 'unused',
        },
      },
    },
    success({
      a: 'a',
      b: {
        a: 'it works',
        b: 'it works',
      },
    }),
  ],
  [
    // {
    //   a: "it works"
    //   b: (b => {
    //     b: "b"
    //     c: (b => :a)("unused")
    //   })("unused")
    // }
    {
      a: 'it works',
      b: {
        0: '@apply',
        1: {
          function: {
            0: '@function',
            1: {
              parameter: 'b',
              body: {
                b: 'b',
                c: {
                  0: '@apply',
                  1: {
                    function: {
                      0: '@function',
                      1: {
                        parameter: 'b',
                        body: { 0: '@lookup', 1: { key: 'a' } },
                      },
                    },
                    argument: 'unused',
                  },
                },
              },
            },
          },
          argument: 'unused',
        },
      },
    },
    success({
      a: 'it works',
      b: {
        b: 'b',
        c: 'it works',
      },
    }),
  ],
])

const stuckApplication =
  '{ f: (n: :Integer) => :n, x: @runtime { _context => 1 }, main: :f(:x) }'

testCases(
  (input: string) => either.flatMap(parse(input), compileWithoutSpans),
  input => `compiling \`${input}\``,
)('residual form of stuck applications', [
  [
    stuckApplication,
    output => {
      assert(either.isRight(output))
      assert.deepEqual(
        valueAtKeyPath(output.value, ['main', '1', 'function', '0']),
        '@lookup',
      )
    },
  ],
])

testCases(parseAndCompileAndRun, input => `running \`${input}\``)(
  'evaluation of stuck applications',
  [
    [
      `${stuckApplication}.main`,
      output => {
        assert(either.isRight(output))
        assert.deepEqual(output.value, toSyntaxTree('1'))
      },
    ],
    [
      '{ o: { h: n => inner, c: n => :h(:n) }, main: @runtime { context => :o.c(:context) } }.main',
      either.makeRight('inner'),
    ],
    [
      '{ main: @runtime { context => { h: n => inner, c: n => :h(:n) }.c(:context) } }.main',
      either.makeRight('inner'),
    ],
  ],
)

compileToInlinePlz('residual applications of indexed functions', [
  [
    '{ o: { h: n => inner, c: n => :h(:n) }, r: @runtime { context => :o.c(:context) } }',
    either.makeRight(
      '{ o: { h: n => inner, c: n => :h(:n) }, r: @runtime { context => :o.c(:context) } }',
    ),
  ],
  [
    '{ m: { f: (n: :Integer) => :m.f(:n) }, g: (x: :Integer) => :m.f(:x) }',
    either.makeRight(
      '{ m: { f: (n: :Integer) => :m.f(:n) }, g: (x: :Integer) => :m.f(:x) }',
    ),
  ],
])
