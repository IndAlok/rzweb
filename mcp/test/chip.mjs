// a cmsis-svd file as vendors of microcontrollers write them.
export const chip = `<?xml version="1.0" encoding="utf-8"?>
<!-- a small part of a microcontroller -->
<device schemaVersion="1.1"><name>CHIP1</name><size>32</size><peripherals>
<peripheral><name>PORTA</name><baseAddress>0x48000000</baseAddress><registers>
<register><name>MODE</name><description>direction of each pin</description><addressOffset>0x0</addressOffset></register>
<register><name>OUT</name><description>level of each pin</description><addressOffset>0x14</addressOffset></register>
</registers></peripheral>
<peripheral derivedFrom="PORTA"><name>PORTB</name><baseAddress>0x48000400</baseAddress></peripheral>
</peripherals></device>
`;
