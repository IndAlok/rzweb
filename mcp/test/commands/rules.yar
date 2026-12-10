rule header { strings: $magic = "ELF" condition: $magic at 1 }
rule whole { condition: true }
