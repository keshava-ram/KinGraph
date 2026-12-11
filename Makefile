all:
	$(MAKE) -C KinGraph all

test:
	$(MAKE) -C KinGraph test

run:
	$(MAKE) -C KinGraph run

clean:
	$(MAKE) -C KinGraph clean

.PHONY: all test run clean
