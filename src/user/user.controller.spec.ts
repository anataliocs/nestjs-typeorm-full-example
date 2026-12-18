import { Test, TestingModule } from '@nestjs/testing';
import { UserController } from './user.controller';
import { UserService } from './user.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';

describe('UserController', () => {
  let controller: UserController;
  const service = {
    create: jest.fn(),
    findAll: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
  };

  beforeEach(async () => {
    Object.values(service).forEach((fn) => fn.mockReset());
    const module: TestingModule = await Test.createTestingModule({
      controllers: [UserController],
      providers: [{ provide: UserService, useValue: service }],
    }).compile();

    controller = module.get(UserController);
  });

  it('create should delegate to the service', () => {
    const dto = { firstName: 'Ada' } as CreateUserDto;
    service.create.mockReturnValue('created');

    expect(controller.create(dto)).toBe('created');
    expect(service.create).toHaveBeenCalledWith(dto);
  });

  it('findAll should delegate to the service', () => {
    service.findAll.mockReturnValue('all');
    expect(controller.findAll()).toBe('all');
  });

  it.each([
    ['findOne', () => controller.findOne('7'), [7]],
    ['remove', () => controller.remove('7'), [7]],
    [
      'update',
      () => controller.update('7', { isActive: false } as UpdateUserDto),
      [7, { isActive: false }],
    ],
  ] as const)('%s should parse the id param', (method, call, args) => {
    void call();
    expect(service[method]).toHaveBeenCalledWith(...args);
  });
});
